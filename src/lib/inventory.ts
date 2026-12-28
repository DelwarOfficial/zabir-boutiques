/**
 * Inventory Reservation-First Engine [v6.8D + Master_Prompt v7.0 §3.4, §6.1]
 *
 * Checkout reserves stock by increasing reserved_quantity only if available
 * stock is enough. It does not deduct final quantity.
 *
 * For multi-variant carts, if any item fails, every successful reservation
 * from the batch is released.
 *
 * CONCURRENCY: When VariantInventoryDO is bound, every reserve call goes
 * through the DO first. The DO serializes per-variant reserve/release
 * across Worker isolates, eliminating the (quantity - reserved_quantity)
 * read-then-write race that exists in pure D1. After the DO confirms, we
 * commit the same write to D1 — D1 remains the source of truth and the
 * DO is re-synced from D1 on every successful commit.
 *
 * If the DO is not bound (local dev), the function falls back to a pure
 * D1 atomic UPDATE, which is the v6.8A behavior and remains race-safe
 * at low concurrency.
 *
 * GUARDRAILS:
 * - Never create orders before reserveVariants() returns ok: true.
 * - stock_reservations expire exactly 10 minutes after creation (Master_Prompt v7.0 §6.3).
 * - Never call reserveVariants() outside src/lib/inventory.ts.
 */
import { nowSql } from "./dates";
import { doConfirm, doReserve, doRelease, doSyncFromD1 } from "./do-client";

type Env = { DB: D1Database; VARIANT_INVENTORY_DO?: DurableObjectNamespace };
export type ReservableItem = { variantId: string; qty: number; reservationId?: string };

async function syncVariantsFromD1(env: Env, variantIds: string[]): Promise<void> {
  if (!env.VARIANT_INVENTORY_DO || variantIds.length === 0) return;
  await Promise.all([...new Set(variantIds)].map(async (variantId) => {
    const row = await env.DB
      .prepare(
        `SELECT quantity, reserved_quantity, COALESCE(sold_quantity, 0) AS sold_quantity
         FROM inventory_items WHERE variant_id = ?1`,
      )
      .bind(variantId)
      .first<{ quantity: number; reserved_quantity: number; sold_quantity: number }>();
    if (row) {
      // RT-22: D1 is authoritative and already committed; a DO sync failure
      // must never fail (or strand) the reservation. The DO rehydrates
      // from D1 on cold start and the D1 atomic guard still prevents
      // oversell with a stale DO.
      await doSyncFromD1(env, variantId, row.quantity, row.reserved_quantity, row.sold_quantity).catch(() => {
        console.warn('[inventory] DO sync failed (non-fatal, D1 authoritative)', { variantId });
      });
    }
  }));
}

export async function syncConfirmedReservationsDoState(env: Env, items: ReservableItem[]): Promise<void> {
  if (!env.VARIANT_INVENTORY_DO || items.length === 0) return;
  await Promise.all(items.map((item) => doConfirm(env, item.variantId, item.qty, item.reservationId)));
  await syncVariantsFromD1(env, items.map((item) => item.variantId));
}

export async function syncReleasedReservationsDoState(env: Env, items: ReservableItem[]): Promise<void> {
  if (!env.VARIANT_INVENTORY_DO || items.length === 0) return;
  await Promise.all(items.map((item) => doRelease(env, item.variantId, item.qty, item.reservationId)));
  await syncVariantsFromD1(env, items.map((item) => item.variantId));
}

export async function reserveVariants(
  env: Env,
  items: ReservableItem[],
  now: string,
): Promise<{ ok: true; reservations: Array<{ variantId: string; reservationId: string; quantity: number }> } | { ok: false; failedVariantId: string }> {
  const db = env.DB;
  if (items.length === 0) return { ok: false, failedVariantId: "EMPTY_CART" };

  for (const item of items) {
    if (!item.variantId || !Number.isInteger(item.qty) || item.qty <= 0) {
      return { ok: false, failedVariantId: item.variantId || "INVALID_ITEM" };
    }
  }

  // Phase 1: DO concurrency gate. Each variant serializes through its
  // own DO instance. This is the Master_Prompt §3.4 critical fix.
  if (env.VARIANT_INVENTORY_DO) {
    for (const item of items) {
      const r = await doReserve(env, item.variantId, item.qty);
      if (!r.ok) {
        // Compensating release for any items that already reserved.
        for (const prev of items) {
          if (prev.variantId === item.variantId) break;
          await doRelease(env, prev.variantId, prev.qty, prev.reservationId);
        }
        return { ok: false, failedVariantId: item.variantId };
      }
      item.reservationId = r.reservationId;
    }
  }

  // Phase 2: D1 source-of-truth commit. The DO gate above means no two
  // Workers can both pass the (quantity - reserved) >= qty check, so
  // this UPDATE is now safe to run.
  const reserveStmts = items.map(item =>
    db.prepare(
      `UPDATE inventory_items
       SET reserved_quantity = reserved_quantity + ?1, updated_at = ?3
       WHERE variant_id = ?2
         AND is_available = 1
         AND (quantity - reserved_quantity - COALESCE(sold_quantity, 0)) >= ?1`
    ).bind(item.qty, item.variantId, now)
  );

  const results = await db.batch(reserveStmts, { atomic: true });
  const failedIndex = results.findIndex(result => result.meta.changes !== 1);

  if (failedIndex === -1) {
    for (const item of items) {
      item.reservationId ??= crypto.randomUUID();
    }
    await syncVariantsFromD1(env, items.map((item) => item.variantId));
    return {
      ok: true,
      reservations: items.map((item) => ({
        variantId: item.variantId,
        reservationId: item.reservationId!,
        quantity: item.qty,
      })),
    };
  }

  // Compensating release: D1 rejected this item. Release it from the DO
  // and from the D1 reservations that succeeded earlier in the batch.
  const successfulItems = items.filter((_, index) => results[index]?.meta.changes === 1);
  if (successfulItems.length > 0) {
    const releaseStmts = successfulItems.map(item =>
      db.prepare(
        `UPDATE inventory_items
         SET reserved_quantity = reserved_quantity - ?1, updated_at = ?3
         WHERE variant_id = ?2 AND reserved_quantity >= ?1`
      ).bind(item.qty, item.variantId, now)
    );
    await db.batch(releaseStmts, { atomic: true });
    if (env.VARIANT_INVENTORY_DO) {
      await Promise.all(successfulItems.map(item => doRelease(env, item.variantId, item.qty, item.reservationId)));
    }
  }
  // Always release the failing item from the DO too.
  if (env.VARIANT_INVENTORY_DO) {
    await doRelease(env, items[failedIndex].variantId, items[failedIndex].qty, items[failedIndex].reservationId);
  }

  return { ok: false, failedVariantId: items[failedIndex].variantId };
}

export async function releaseReservedVariants(
  env: Env,
  items: ReservableItem[],
  now: string,
): Promise<void> {
  if (items.length === 0) return;
  const db = env.DB;
  const releaseStmts = items.flatMap((item) => {
    const stmts = [
      db.prepare(
        `UPDATE inventory_items
         SET reserved_quantity = reserved_quantity - ?1, updated_at = ?3
         WHERE variant_id = ?2 AND reserved_quantity >= ?1`
      ).bind(item.qty, item.variantId, now),
    ];
    if (item.reservationId) {
      stmts.push(
        db.prepare(
          `UPDATE stock_reservations
           SET status = 'released', updated_at = ?2
           WHERE id = ?1 AND status IN ('active','release_requested')`
        ).bind(item.reservationId, now),
      );
    }
    return stmts;
  });
  await db.batch(releaseStmts, { atomic: true });
  await syncReleasedReservationsDoState(env, items);
}

export async function claimReservationsForRelease(
  db: D1Database,
  items: ReservableItem[],
  now: string,
): Promise<ReservableItem[]> {
  const claimable = items.filter((item) => item.reservationId);
  if (claimable.length === 0) return [];

  const results = await db.batch(
    claimable.map((item) =>
      db.prepare(
        `UPDATE stock_reservations
         SET release_requested_at = ?2, status = 'release_requested', updated_at = ?2
         WHERE id = ?1 AND release_requested_at IS NULL AND status = 'active'`,
      ).bind(item.reservationId, now),
    ),
    { atomic: true },
  );

  return claimable.filter((_, index) => results[index]?.meta.changes === 1);
}

/**
 * Release expired active reservations and mark them released.
 * Called by the hourly cron job (Master Plan V7 §12.3, V8 RT-001).
 *
 * Bounded + chunked: processes at most `maxRows` reservations per invocation
 * and splits D1 writes into chunks that stay well under the statement limit.
 *
 * RT-001: order_id is always populated (orders.ts writes the order and its
 * reservations in one atomic batch), so every reservation has a real order.
 * A flat expires_at sweep with no regard for order status released stock
 * out from under orders still legitimately in flight — a payment redirect
 * that takes longer than the reservation TTL (common on a slow mobile
 * connection through bKash), or a fraud pending_review order waiting on
 * staff overnight. reconcilePendingPayments (reconciliation.ts) already
 * owns the decision to cancel + release those after a real abandonment
 * window (2h); this sweep must not race ahead of it. Anything NOT in one
 * of those two live states (already cancelled, confirmed-then-somehow-
 * still-active, etc.) is still swept normally as a safety net.
 */
export async function cleanExpiredReservations(env: Env, maxRows = 200): Promise<void> {
  const db = env.DB;
  const now = nowSql();

  const expired = await db.prepare(
    `SELECT r.id, r.variant_id, r.quantity FROM stock_reservations r
     JOIN orders o ON o.id = r.order_id
     WHERE r.status = 'active'
       AND r.expires_at < ?2
       AND r.release_requested_at IS NULL
       AND o.status NOT IN ('pending_review', 'pending_payment')
    LIMIT ?1`
  ).bind(maxRows, now).all<{ id: string; variant_id: string; quantity: number }>();

  const rows = expired.results ?? [];
  if (rows.length === 0) return;

  const CHUNK_ROWS = 25;
  for (let i = 0; i < rows.length; i += CHUNK_ROWS) {
    const chunk = rows.slice(i, i + CHUNK_ROWS);
    const stmts = [
      ...chunk.map(row =>
        db.prepare(
          `UPDATE stock_reservations
           SET release_requested_at = ?2, status = 'release_requested', updated_at = ?2
           WHERE id = ?1 AND release_requested_at IS NULL AND status = 'active'`
        ).bind(row.id, now)
      ),
    ];
    const claims = await db.batch(stmts, { atomic: true });
    const claimedRows = chunk.filter((_, index) => claims[index]?.meta.changes === 1);
    for (const row of claimedRows) {
      if (env.VARIANT_INVENTORY_DO) {
        await doRelease(env, row.variant_id, row.quantity, row.id);
      }
      await db.batch([
        db.prepare(
          `UPDATE inventory_items
           SET reserved_quantity = reserved_quantity - ?1, updated_at = ?3
           WHERE variant_id = ?2 AND reserved_quantity >= ?1`
        ).bind(row.quantity, row.variant_id, now),
        db.prepare(
          `UPDATE stock_reservations SET status = 'released', updated_at = ?2 WHERE id = ?1 AND status = 'release_requested'`
        ).bind(row.id, now),
      ], { atomic: true });
    }
    await syncVariantsFromD1(env, claimedRows.map((row) => row.variant_id));
  }
}

/**
 * Confirm a reservation: stock_reservations go from 'active' to 'confirmed'
 * and inventory_items decrements both quantity and reserved_quantity.
 * Used at payment-verified time.
 */
export async function confirmReservedVariants(
  env: Env,
  items: ReservableItem[],
  now: string,
): Promise<{ ok: true } | { ok: false; failedVariantId: string }> {
  if (items.length === 0) return { ok: true };
  const db = env.DB;
  // Build the batched statements while recording the flat index of each
  // item's inventory-deduct statement. The batch is interleaved (inventory
  // stmt, then an optional reservation stmt), so per-item indices must be
  // tracked explicitly — a fixed `index * (reservationId ? 2 : 1)` stride
  // is wrong when items have mixed reservationId presence (INV-2: it could
  // read the wrong statement's result, masking a failed deduction or
  // reporting a false failure).
  const inventoryStmtIndex: number[] = [];
  const deductStmts: ReturnType<typeof db.prepare>[] = [];
  for (const item of items) {
    inventoryStmtIndex.push(deductStmts.length);
    deductStmts.push(
      db.prepare(
        `UPDATE inventory_items
         SET reserved_quantity = reserved_quantity - ?1,
             quantity = quantity - ?1,
             updated_at = ?3
         WHERE variant_id = ?2 AND reserved_quantity >= ?1 AND quantity >= ?1`
      ).bind(item.qty, item.variantId, now),
    );
    if (item.reservationId) {
      deductStmts.push(
        db.prepare(
          `UPDATE stock_reservations
           SET status = 'confirmed', updated_at = ?2
           WHERE id = ?1 AND status = 'active'`
        ).bind(item.reservationId, now),
      );
    }
  }
  const results = await db.batch(deductStmts, { atomic: true });
  const failedIndex = inventoryStmtIndex.findIndex(
    (stmtIndex) => results[stmtIndex]?.meta.changes !== 1,
  );
  if (failedIndex === -1) {
    await syncConfirmedReservationsDoState(env, items);
    return { ok: true };
  }
  return { ok: false, failedVariantId: items[failedIndex].variantId };
}

/**
 * Confirm all reservations attached to an order via verified per-item
 * steps (claim -> deduct+marker -> confirm), then run caller-supplied
 * statements (order status flip, history row). A 0-change UPDATE does not
 * roll back a D1 batch, so each step's result is checked before moving on
 * and earlier items are compensated when a later deduct fails. Stock
 * mutation is routed exclusively through this library helper (the
 * sanctioned D1 layer that also syncs VariantInventoryDO state) — route
 * handlers MUST NOT touch inventory_items directly (V8 Guardrail #17).
 *
 * Returns:
 *   - { ok: true, items } — reservations confirmed, DO state synced.
 *   - { ok: false, reason: 'no_active_reservations' } — nothing to confirm.
 *   - { ok: false, reason: 'deduct_failed', failedVariantId } — D1 guard
 *     rejected a deduction (should not happen post-reserve; indicates drift).
 *   - { ok: false, reason: 'in_progress' } — another attempt owns a claim.
 *   - { ok: false, reason: 'transition_conflict' } — stock confirmed but the
 *     caller's guarded order transition matched 0 rows.
 */
export async function confirmReservationsForOrder(
  env: Env,
  orderId: string,
  now: string,
  extraStmts: D1PreparedStatement[] = [],
): Promise<
  | { ok: true; items: ReservableItem[] }
  | { ok: false; reason: 'no_active_reservations' | 'deduct_failed' | 'in_progress' | 'transition_conflict'; failedVariantId?: string }
> {
  const db = env.DB;
  // RT-03 fix: the previous single-batch version embedded the caller's
  // order-flip in the same atomic batch and only checked deduct results
  // afterwards — a 0-change deduct does not roll back a D1 batch, so the
  // order flipped to staff_confirmed while stock never moved. Confirm now
  // runs claim -> deduct(+marker) -> confirm per reservation, verifies
  // every step, compensates earlier items on failure, and only then runs
  // the caller's extra statements.
  const res = await db
    .prepare(
      `SELECT id, variant_id, quantity, status, release_requested_at FROM stock_reservations
       WHERE order_id = ?1 AND status IN ('active','release_requested','confirmed')`,
    )
    .bind(orderId)
    .all<{ id: string; variant_id: string; quantity: number; status: string; release_requested_at: string | null }>();
  const rows = res.results ?? [];
  if (rows.length === 0) return { ok: false, reason: 'no_active_reservations' };

  const nowDate = new Date(`${now.replace(' ', 'T')}Z`);
  const staleCutoff = Number.isNaN(nowDate.getTime()) ? now : nowSql(new Date(nowDate.getTime() - 120_000));

  const done: ReservableItem[] = [];
  const confirmedHere: ReservableItem[] = [];

  const markerIdFor = (reservationId: string) => `confirm:${reservationId}`;
  const markerExists = async (reservationId: string) =>
    !!(await db.prepare(`SELECT id FROM stock_adjustments WHERE id = ?1`).bind(markerIdFor(reservationId)).first());

  const compensateItem = async (item: ReservableItem) => {
    try {
      await db.batch([
        db.prepare(
          `UPDATE inventory_items
           SET reserved_quantity = reserved_quantity + ?1,
               sold_quantity = sold_quantity - ?1,
               updated_at = ?3
           WHERE variant_id = ?2 AND sold_quantity >= ?1`,
        ).bind(item.qty, item.variantId, now),
        db.prepare(
          `UPDATE stock_reservations SET status = 'active', release_requested_at = NULL, updated_at = ?2
           WHERE id = ?1 AND status = 'confirmed'`,
        ).bind(item.reservationId!, now),
        db.prepare(`DELETE FROM stock_adjustments WHERE id = ?1`).bind(markerIdFor(item.reservationId!)),
      ], { atomic: true });
    } catch { /* best-effort compensation; caller sees deduct_failed */ }
  };

  for (const row of rows) {
    const item: ReservableItem = { variantId: row.variant_id, qty: row.quantity, reservationId: row.id };
    if (row.status === 'confirmed') { done.push(item); continue; }

    if (row.status === 'active') {
      const claim = await db.prepare(
        `UPDATE stock_reservations SET status = 'release_requested', release_requested_at = ?2, updated_at = ?2
         WHERE id = ?1 AND status = 'active'`,
      ).bind(row.id, now).run();
      if (claim.meta.changes !== 1) {
        const fresh = await db.prepare(`SELECT status FROM stock_reservations WHERE id = ?1`).bind(row.id).first<{ status: string }>();
        if (fresh?.status === 'confirmed') { done.push(item); continue; }
        return { ok: false, reason: 'in_progress', failedVariantId: item.variantId };
      }
    } else {
      // release_requested: a previous attempt claimed it. Resume only when
      // the claim is stale (crashed attempt); otherwise another attempt owns it.
      const takeover = await db.prepare(
        `UPDATE stock_reservations SET release_requested_at = ?2, updated_at = ?2
         WHERE id = ?1 AND status = 'release_requested' AND release_requested_at < ?3`,
      ).bind(row.id, now, staleCutoff).run();
      if (takeover.meta.changes !== 1) {
        return { ok: false, reason: 'in_progress', failedVariantId: item.variantId };
      }
    }

    // Deduct + deterministic marker in one atomic batch. The marker insert
    // is gated on changes() from the deduct so a 0-change deduct cannot
    // leave a false marker; a PK conflict on retry proves a prior attempt
    // already deducted.
    const markerId = markerIdFor(row.id);
    let deductChanges: number | null = null;
    try {
      const deductResults = await db.batch([
        db.prepare(
          `UPDATE inventory_items
           SET reserved_quantity = reserved_quantity - ?1,
               sold_quantity = COALESCE(sold_quantity, 0) + ?1,
               updated_at = ?3
           WHERE variant_id = ?2 AND reserved_quantity >= ?1
             AND EXISTS (SELECT 1 FROM stock_reservations WHERE id = ?4 AND status = 'release_requested')`,
        ).bind(item.qty, item.variantId, now, row.id),
        db.prepare(
          `INSERT INTO stock_adjustments (id, variant_id, delta, reason, adjusted_by, created_at)
           SELECT ?1, ?2, ?3, 'order_confirm', NULL, ?4 WHERE (SELECT changes()) = 1`,
        ).bind(markerId, item.variantId, item.qty, now),
      ], { atomic: true });
      deductChanges = deductResults[0]?.meta.changes ?? 0;
    } catch {
      if (!(await markerExists(row.id))) {
        await db.prepare(
          `UPDATE stock_reservations SET status = 'active', release_requested_at = NULL, updated_at = ?2
           WHERE id = ?1 AND status = 'release_requested'`,
        ).bind(row.id, now).run().catch(() => {});
        for (const prev of confirmedHere) await compensateItem(prev);
        return { ok: false, reason: 'deduct_failed', failedVariantId: item.variantId };
      }
      deductChanges = 1; // prior attempt deducted; marker proves it
    }

    if (deductChanges !== 1) {
      await db.batch([
        db.prepare(`DELETE FROM stock_adjustments WHERE id = ?1`).bind(markerId),
        db.prepare(
          `UPDATE stock_reservations SET status = 'active', release_requested_at = NULL, updated_at = ?2
           WHERE id = ?1 AND status = 'release_requested'`,
        ).bind(row.id, now),
      ], { atomic: true }).catch(() => {});
      for (const prev of confirmedHere) await compensateItem(prev);
      return { ok: false, reason: 'deduct_failed', failedVariantId: item.variantId };
    }

    // Marker fallback if changes() did not survive the batch connection.
    if (!(await markerExists(row.id))) {
      await db.prepare(
        `INSERT OR IGNORE INTO stock_adjustments (id, variant_id, delta, reason, adjusted_by, created_at)
         VALUES (?1, ?2, ?3, 'order_confirm', NULL, ?4)`,
      ).bind(markerId, item.variantId, item.qty, now).run().catch(() => {});
    }

    const confirm = await db.prepare(
      `UPDATE stock_reservations SET status = 'confirmed', updated_at = ?2
       WHERE id = ?1 AND status = 'release_requested'`,
    ).bind(row.id, now).run();
    if (confirm.meta.changes !== 1) {
      const fresh = await db.prepare(`SELECT status FROM stock_reservations WHERE id = ?1`).bind(row.id).first<{ status: string }>();
      if (fresh?.status !== 'confirmed') {
        return { ok: false, reason: 'in_progress', failedVariantId: item.variantId };
      }
    }
    done.push(item);
    confirmedHere.push(item);
  }

  // Caller side effects (order flip + history) run only after every stock
  // step verified, sequentially so a failed flip cannot leave orphan history.
  for (const stmt of extraStmts) {
    const r = await stmt.run();
    if (r.meta.changes !== 1) {
      return { ok: false, reason: 'transition_conflict' };
    }
  }

  await syncConfirmedReservationsDoState(env, done);
  return { ok: true, items: done };
}

/**
 * K-38 / Master Plan §13.1: compensating transaction for an online order
 * cancelled AFTER confirm() already shifted its units from reserved to
 * sold. This is the ONLY way to undo that stock effect — staff must not
 * hand-edit inventory to compensate. Idempotent per (order_id, variant_id):
 * an `order_status_history` row recording this exact reversal is the
 * dedup key, so a retried cancel (or a replayed request) does not double
 * credit sold_quantity back.
 */
export async function reverseConfirm(
  env: Env,
  orderId: string,
  now: string,
): Promise<{ ok: true; reversed: Array<{ variantId: string; qty: number }> } | { ok: false; reason: 'already_reversed' | 'no_order_items' }> {
  const db = env.DB;

  const alreadyReversed = await db
    .prepare(`SELECT id FROM order_status_history WHERE order_id = ?1 AND note = 'reverseConfirm:stock_reversed' LIMIT 1`)
    .bind(orderId)
    .first<{ id: string }>();
  if (alreadyReversed) return { ok: false, reason: 'already_reversed' };

  const itemsRes = await db
    .prepare(`SELECT variant_id, quantity FROM order_items WHERE order_id = ?1`)
    .bind(orderId)
    .all<{ variant_id: string; quantity: number }>();
  const items = itemsRes.results ?? [];
  if (items.length === 0) return { ok: false, reason: 'no_order_items' };

  const stmts = items.map((item) =>
    db.prepare(
      `UPDATE inventory_items
       SET sold_quantity = sold_quantity - ?1, updated_at = ?3
       WHERE variant_id = ?2 AND sold_quantity >= ?1`,
    ).bind(item.quantity, item.variant_id, now),
  );
  // Idempotency marker in the same atomic batch as the stock reversal —
  // both commit together, or neither does.
  stmts.push(
    db.prepare(
      `INSERT INTO order_status_history (id, order_id, from_status, to_status, changed_by, note, created_at)
       VALUES (?1, ?2, NULL, 'cancelled', NULL, 'reverseConfirm:stock_reversed', ?3)`,
    ).bind(crypto.randomUUID(), orderId, now),
  );
  await db.batch(stmts, { atomic: true });

  const reversed = items.map((item) => ({ variantId: item.variant_id, qty: item.quantity }));
  await syncVariantsFromD1(env, reversed.map((r) => r.variantId));
  return { ok: true, reversed };
}
