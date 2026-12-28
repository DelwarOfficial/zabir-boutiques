/**
 * UddoktaPay Payment Integration [v6.8B]
 * - Browser redirects never mark an order paid.
 * - Paid status requires webhook authenticity + server-to-server verification + amount match.
 * - Forward-only payment status transitions.
 *
 * Verify Payment API (POST {baseUrl}/api/verify-payment) returns, among others:
 *   { status: 'COMPLETED'|'PENDING'|..., amount: "100.00", invoice_id, metadata: {...} }
 * `amount` echoes the value passed at charge creation, so it is the authoritative
 * amount to reconcile against our stored payments.amount_paisa.
 */

export type PaymentStatus = 'created' | 'pending' | 'processing' | 'paid' | 'partially_paid' | 'failed' | 'cancelled' | 'expired' | 'refunded' | 'partially_refunded';

import { UddoktaPayClient } from './integrations/uddoktapay';
import { confirmReservationsForOrder, releaseReservedVariants } from './inventory';

export interface VerifiedPayment {
  status: PaymentStatus;
  /** Verified amount converted to INTEGER paisa, or null if absent/unparseable. */
  amountPaisa: number | null;
  /** invoice_id echoed by the gateway, or null. */
  verifiedInvoiceId: string | null;
  /** metadata object echoed by the gateway (e.g. { order_id }), or null. */
  metadata: Record<string, unknown> | null;
  /**
   * N-28: required by the provider's refund API, and returned only by
   * verify-payment — if it is not captured here it cannot be recovered later,
   * making the payment permanently unrefundable.
   */
  transactionId: string | null;
  /** Provider-side method (bkash, nagad, ...). Also required for refunds. */
  paymentMethod: string | null;
  rawResponse: string;
}

/** Convert a decimal-taka string like "100.00" to INTEGER paisa. Null on bad input. */
export function takaStringToPaisa(amount: unknown): number | null {
  if (typeof amount !== 'string' && typeof amount !== 'number') return null;
  const value = Number(amount);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

/**
 * Verify payment status server-to-server with UddoktaPay.
 * Uses ProviderHealthDO circuit breaker to short-circuit when provider is down.
 */
export async function verifyUddoktaPayment(
  invoiceId: string,
  apiKey: string,
  baseUrl: string,
  env?: { DB?: D1Database; PROVIDER_HEALTH_DO?: DurableObjectNamespace },
): Promise<VerifiedPayment> {
  return new UddoktaPayClient({ ...env, UDDOKTAPAY_API_KEY: apiKey, UDDOKTAPAY_BASE_URL: baseUrl }).verifyPayment(invoiceId);
}

/**
 * Forward-only payment status update. P0-002 audit fix: the
 * `applyPaymentVerified` function inlines the same UPDATE inside its
 * atomic batch so the claim + status + side effects are all-or-nothing.
 * The standalone helper below is kept for callers (e.g. the
 * reconciliation cron) that need to mark a payment paid without
 * re-running the inventory deduct.
 *
 * Will not transition backwards (e.g. paid -> pending).
 */
export async function markPaymentPaid(
  db: D1Database,
  invoiceId: string,
  now: string
): Promise<boolean> {
  const result = await db.prepare(
    `UPDATE payments
     SET status = 'paid', verified_at = ?1, updated_at = ?1
     WHERE invoice_id = ?2
       AND status IN ('created','pending','processing')`
  ).bind(now, invoiceId).run();

  return result.meta.changes === 1;
}

/**
 * Forward-only partial-prepay status update (50% advance captured,
 * balance pending on delivery). Same atomic-batch rationale as
 * markPaymentPaid above.
 */
export async function markPaymentPartiallyPaid(
  db: D1Database,
  invoiceId: string,
  now: string
): Promise<boolean> {
  const result = await db.prepare(
    `UPDATE payments
     SET status = 'partially_paid', verified_at = ?1, updated_at = ?1
     WHERE invoice_id = ?2
       AND status IN ('created','pending','processing')`
  ).bind(now, invoiceId).run();

  return result.meta.changes === 1;
}

export type ApplyPaymentResult =
  | { ok: true; status: 'paid' | 'partially_paid' | 'paid_over_allocated'; isPartialPrepay: boolean; alreadyProcessed: boolean }
  | { ok: false; code: 'PAYMENT_NOT_FOUND' | 'AMOUNT_MISMATCH' | 'INVOICE_ORDER_MISMATCH' | 'ORDER_CANCELLED' };

/**
 * Single source-of-truth for "a payment has been verified by the gateway".
 * Used by BOTH the inline webhook path (when PAYMENT_WEBHOOKS queue is
 * unavailable) and the queue consumer. Idempotency is enforced by a
 * payment_events UNIQUE(invoice_id, event_type, status) claim that
 * happens BEFORE any other DB write.
 *
 * On success, performs:
 *   1. Claim payment_events row (INSERT OR IGNORE). If 0 changes, return
 *      alreadyProcessed: true (replay-safe).
 *   2. UPDATE payments.status to 'paid' or 'partially_paid', guarded by
 *      current status so a replay cannot re-flip.
 *   3. Confirm stock_reservations and decrement inventory_items in one
 *      atomic batch. Over-allocated variants move the order to
 *      'paid_over_allocated' for staff review.
 *   4. UPDATE orders.payment_status and orders.status to the matching
 *      payment_verified / staff_confirmed state, guarded so a replay
 *      does not re-deduct.
 */
export async function applyPaymentVerified(
  env: { DB: D1Database; VARIANT_INVENTORY_DO?: DurableObjectNamespace; ANALYTICS?: AnalyticsEngineDataset },
  invoiceId: string,
  verified: { amountPaisa: number | null; metadata: Record<string, unknown> | null; rawResponse: string },
  now: string
): Promise<ApplyPaymentResult> {
  const db = env.DB;

  // 1. Read the payment row.
  const payment = await db
    .prepare(`SELECT id, order_id, amount_paisa, status FROM payments WHERE invoice_id = ?1`)
    .bind(invoiceId)
    .first<{ id: string; order_id: string; amount_paisa: number; status: string }>();
  if (!payment) return { ok: false, code: 'PAYMENT_NOT_FOUND' };

  // 2. Amount authority: verified amount MUST match what we charged.
  if (verified.amountPaisa === null || verified.amountPaisa !== payment.amount_paisa) {
    const firstItem = await db
      .prepare(`SELECT variant_id FROM order_items WHERE order_id = ?1 LIMIT 1`)
      .bind(payment.order_id)
      .first<{ variant_id: string }>();
    await db
      .prepare(
        `INSERT INTO low_stock_alerts (id, variant_id, message, created_at)
         VALUES (?1, ?2, ?3, ?4)`,
      )
      .bind(
        crypto.randomUUID(),
        firstItem?.variant_id ?? 'unknown',
        `payment_amount_mismatch invoice=${invoiceId} expected=${payment.amount_paisa} verified=${verified.amountPaisa}. Manual review required.`,
        now,
      )
      .run();
    return { ok: false, code: 'AMOUNT_MISMATCH' };
  }

  // 3. metadata.order_id must match payment.order_id (defends against invoice
  // reuse). K-07: this used to only check when metadata was present, so a
  // gateway response that omitted metadata entirely silently skipped the
  // check instead of failing closed. We always set metadata.order_id at
  // checkout-create time (uddoktapay/client.ts), so a genuine verify
  // response for our own payment always has it — missing/malformed
  // metadata is now treated as a mismatch, not a pass.
  const verifiedOrderId = verified.metadata && typeof verified.metadata.order_id === 'string' ? verified.metadata.order_id : null;
  if (verifiedOrderId !== payment.order_id) {
    return { ok: false, code: 'INVOICE_ORDER_MISMATCH' };
  }

  // 4. Decide partial vs full. The order is partial-prepay if metadata
  //    tags it OR if the captured amount is less than the order total.
  const orderRow = await db
    .prepare(`SELECT total_paisa, status FROM orders WHERE id = ?1`)
    .bind(payment.order_id)
    .first<{ total_paisa: number; status: string }>();
  const orderTotalPaisa = orderRow?.total_paisa ?? Infinity;
  const isPartialPrepay =
    verified.metadata?.type === 'partial_prepay' || payment.amount_paisa < orderTotalPaisa;

  // 6. Build the entire side-effect batch up-front. P0-002 + P0-003:
  //    The payment_events claim, payments.status update, and (for full
  //    payments) the inventory deduct + reservation confirm + order
  //    status advance ALL run in one atomic batch. If anything fails,
  //    the entire batch rolls back — including the claim — so a retry
  //    can re-run everything. This closes the partial-failure window
  //    where a successful claim but a failed status update left
  //    payments.status stuck.
  // K-06/INV-2: the id must be DETERMINISTIC per (invoice, outcome), not a
  // fresh crypto.randomUUID() — a random id can never collide with itself,
  // which made this claim's INSERT OR IGNORE always "succeed" and the
  // `eventResult.meta.changes !== 1` replay check below unreachable dead
  // code. A second applyPaymentVerified call for the same invoice+outcome
  // (queue redelivery, or the inline-webhook and queue-consumer paths
  // racing) now actually collides here.
  const applyEventStatus = isPartialPrepay ? 'partially_paid' : 'paid';
  const eventId = `apply:${invoiceId}:${applyEventStatus}`;
  const claimStmt = db
    .prepare(
      `INSERT OR IGNORE INTO payment_events (id, payment_id, invoice_id, event_type, status, raw_payload, created_at)
       VALUES (?1, ?2, ?3, 'webhook', ?4, ?5, ?6)`,
    )
    .bind(
      eventId,
      payment.id,
      invoiceId,
      applyEventStatus,
      verified.rawResponse,
      now,
    );

  // RT-04: money captured for an already-cancelled order must be recorded
  // (so staff can refund it) but must never be reported as a successful
  // payment verification or move stock.
  if (orderRow?.status === 'cancelled') {
    const variantRow = await db
      .prepare(`SELECT variant_id FROM stock_reservations WHERE order_id = ?1 LIMIT 1`)
      .bind(payment.order_id)
      .first<{ variant_id: string }>();
    await db.batch([
      claimStmt,
      db.prepare(
        `UPDATE payments SET status = ?3, verified_at = ?1, updated_at = ?1
         WHERE invoice_id = ?2 AND status IN ('created','pending','processing')`,
      ).bind(now, invoiceId, applyEventStatus),
      db.prepare(
        `INSERT INTO low_stock_alerts (id, variant_id, message, created_at) VALUES (?1, ?2, ?3, ?4)`,
      ).bind(crypto.randomUUID(), variantRow?.variant_id ?? 'unknown', 'paid verification arrived after order cancellation. Refund review required.', now),
    ], { atomic: true });
    return { ok: false, code: 'ORDER_CANCELLED' };
  }

  if (isPartialPrepay) {
    // Partial-prepay path: only the claim, the payments.status update,
    // and the orders.payment_status update. Stock is NOT deducted
    // here — the COD balance on delivery triggers the deduct via
    // staff confirm.
    const partialPaymentStatusStmt = db
      .prepare(
        `UPDATE payments SET status = 'partially_paid', verified_at = ?1, updated_at = ?1
         WHERE invoice_id = ?2 AND status IN ('created','pending','processing')`,
      )
      .bind(now, invoiceId);
    const partialOrderStatusStmt = db
      .prepare(
        `UPDATE orders SET payment_status = 'partially_paid', updated_at = ?2
         WHERE id = ?1 AND payment_status IN ('created','pending','processing')`,
      )
      .bind(payment.order_id, now);

    const partialBatch = await db.batch(
      [claimStmt, partialPaymentStatusStmt, partialOrderStatusStmt],
      { atomic: true },
    );
    const eventResult = partialBatch[0];
    if (eventResult.meta.changes !== 1) {
      return {
        ok: true,
        status: 'partially_paid',
        isPartialPrepay: true,
        alreadyProcessed: true,
      };
    }
    return {
      ok: true,
      status: 'partially_paid',
      isPartialPrepay: true,
      alreadyProcessed: false,
    };
  }

  // Full-payment path (RT-01/RT-02 fix): the claim and payment status
  // commit FIRST and are checked before any stock moves. The previous
  // single-batch version checked the claim after deduct/confirm/order
  // statements had already executed — a duplicate delivery still deducted
  // (its deduct had no reservation-status guard), and a 0-change deduct
  // still confirmed the reservation and flipped the order. Stock now moves
  // only through confirmReservationsForOrder's verified per-item steps.
  const paymentStatusStmt = db
    .prepare(
      `UPDATE payments SET status = 'paid', verified_at = ?1, updated_at = ?1
       WHERE invoice_id = ?2 AND status IN ('created','pending','processing')`,
    )
    .bind(now, invoiceId);
  const orderStatusStmt = db
    .prepare(
      `UPDATE orders SET payment_status = 'paid', status = 'payment_verified', updated_at = ?2
       WHERE id = ?1 AND status IN ('pending_review','pending_payment')`,
    )
    .bind(payment.order_id, now);

  const claimBatch = await db.batch([claimStmt, paymentStatusStmt], { atomic: true });
  const alreadyProcessed = claimBatch[0]?.meta.changes !== 1;

  const allReservations = await db
    .prepare(
      `SELECT id, variant_id, quantity, status FROM stock_reservations
       WHERE order_id = ?1 AND status IN ('active','release_requested','confirmed')`,
    )
    .bind(payment.order_id)
    .all<{ id: string; variant_id: string; quantity: number; status: string }>();
  const allReservationRows = allReservations.results ?? [];

  const freshOrder = async () =>
    db.prepare(`SELECT status FROM orders WHERE id = ?1`).bind(payment.order_id).first<{ status: string }>();

  if (allReservationRows.length === 0) {
    await orderStatusStmt.run();
    return { ok: true, status: 'paid', isPartialPrepay: false, alreadyProcessed };
  }

  if (allReservationRows.every((r) => r.status === 'confirmed')) {
    // Manual confirm already moved the stock; never deduct again.
    await orderStatusStmt.run();
    return { ok: true, status: 'paid', isPartialPrepay: false, alreadyProcessed };
  }

  const confirmResult = await confirmReservationsForOrder(env, payment.order_id, now);
  if (confirmResult.ok) {
    await orderStatusStmt.run();
    const fresh = await freshOrder();
    if (fresh?.status === 'cancelled') {
      await db.prepare(
        `INSERT INTO low_stock_alerts (id, variant_id, message, created_at) VALUES (?1, ?2, ?3, ?4)`,
      ).bind(crypto.randomUUID(), allReservationRows[0]?.variant_id ?? 'unknown', 'paid verification arrived after order cancellation. Refund review required.', now).run().catch(() => {});
      return { ok: false, code: 'ORDER_CANCELLED' };
    }
    return { ok: true, status: 'paid', isPartialPrepay: false, alreadyProcessed };
  }
  if (confirmResult.reason === 'in_progress') {
    return { ok: true, status: 'paid', isPartialPrepay: false, alreadyProcessed: true };
  }
  if (confirmResult.reason === 'no_active_reservations') {
    await orderStatusStmt.run();
    return { ok: true, status: 'paid', isPartialPrepay: false, alreadyProcessed };
  }

  // deduct_failed: stock did not move — never report payment_verified.
  // Release the unconfirmed reservations and move to the staff exception.
  const releasable = allReservationRows
    .filter((r) => r.status !== 'confirmed')
    .map((r) => ({ variantId: r.variant_id, qty: r.quantity, reservationId: r.id }));
  if (releasable.length > 0) {
    await releaseReservedVariants(env, releasable, now).catch(() => {});
  }
  await db.batch([
    db.prepare(
      `UPDATE orders SET status = 'paid_over_allocated', updated_at = ?2
       WHERE id = ?1 AND status NOT IN ('paid_over_allocated','cancelled','refunded')`,
    ).bind(payment.order_id, now),
    db.prepare(
      `INSERT INTO low_stock_alerts (id, variant_id, message, created_at)
       VALUES (?1, ?2, 'paid_over_allocated for order. Sourcing/substitution/refund needed.', ?3)`,
    ).bind(crypto.randomUUID(), allReservationRows[0]?.variant_id ?? 'unknown', now),
  ], { atomic: true });
  const freshAfterFailure = await freshOrder();
  if (freshAfterFailure?.status === 'cancelled') {
    return { ok: false, code: 'ORDER_CANCELLED' };
  }
  return {
    ok: true,
    status: 'paid_over_allocated',
    isPartialPrepay: false,
    alreadyProcessed,
  };
}
