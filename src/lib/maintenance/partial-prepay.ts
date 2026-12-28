/**
 * Partial-Prepayment Expiry Sweeper [v6.8D]
 *
 * Background: an order in `partially_paid` (advance via UddoktaPay, balance
 * on delivery) keeps its stock_reservations active. If staff never confirms
 * the order (e.g. customer abandoned the parcel at the courier step), the
 * reservations would normally be released by the every-10-minute reservation
 * expiry cron (30-minute TTL). This sweeper is a safety net for the case
 * where staff partially confirmed and the order is now stuck in
 * `partially_paid` longer than 24h without progressing.
 *
 * It releases the remaining stock_reservations (status='active'), sets the
 * order to 'cancelled' with a marker note in order_status_history, and
 * writes a low_stock_alerts row for the first affected variant so the
 * staff dashboard surfaces it.
 */
import { nowSql } from '../dates';
import { claimReservationsForRelease, releaseReservedVariants } from '../inventory';

const PARTIAL_PREPAY_MAX_AGE_HOURS = 24;

export async function sweepStalePartialPrepayOrders(db: D1Database): Promise<{ cancelledOrders: number; releasedReservations: number }> {
  const now = nowSql();
  const cutoff = nowSql(new Date(Date.now() - PARTIAL_PREPAY_MAX_AGE_HOURS * 60 * 60 * 1000));

  // Find stale partially_paid orders older than the cutoff.
  const stale = await db.prepare(
    `SELECT id FROM orders
     WHERE payment_status = 'partially_paid'
       AND status IN ('pending_review','pending_payment')
       AND created_at < ?1
     LIMIT 50`
  ).bind(cutoff).all<{ id: string }>();

  const rows = stale.results ?? [];
  if (rows.length === 0) return { cancelledOrders: 0, releasedReservations: 0 };

  let cancelledOrders = 0;
  let releasedReservations = 0;

  for (const order of rows) {
    // P0-004 audit fix: read the order's actual current status so the
    // history row's from_status matches the state machine, not the
    // payment status.
    const orderRow = await db
      .prepare(`SELECT status FROM orders WHERE id = ?1`)
      .bind(order.id)
      .first<{ status: string }>();
    const fromStatus = orderRow?.status ?? 'pending_review';

    const reservations = await db.prepare(
      `SELECT id, variant_id, quantity FROM stock_reservations
       WHERE order_id = ?1 AND status = 'active'`
    ).bind(order.id).all<{ id: string; variant_id: string; quantity: number }>();

    const resRows = reservations.results ?? [];
    if (resRows.length > 0) {
      const claimedItems = await claimReservationsForRelease(
        db,
        resRows.map((r) => ({ variantId: r.variant_id, qty: r.quantity, reservationId: r.id })),
        now,
      );
      await releaseReservedVariants(
        { DB: db },
        claimedItems,
        now,
      );
      releasedReservations += claimedItems.length;
    }

    // Atomic order status flip + history row so the audit chain is
    // consistent. Guard the UPDATE so a concurrent confirm/cancel cannot
    // race us into a phantom cancelled state.
    await db.batch(
      [
        db.prepare(
          `UPDATE orders SET status = 'cancelled', updated_at = ?2
           WHERE id = ?1 AND status = ?3`,
        ).bind(order.id, now, fromStatus),
        db.prepare(
          `INSERT INTO order_status_history (id, order_id, from_status, to_status, note, created_at)
           VALUES (?1, ?2, ?3, 'cancelled', 'auto-cancelled: partial_prepay not confirmed within 24h', ?4)`,
        ).bind(crypto.randomUUID(), order.id, fromStatus, now),
      ],
      { atomic: true },
    );

    const firstVariant = resRows[0]?.variant_id;
    if (firstVariant) {
      await db.prepare(
        `INSERT INTO low_stock_alerts (id, variant_id, message, created_at)
         VALUES (?1, ?2, 'partial_prepay order auto-cancelled after 24h. Advance refund required via staff cancel.', ?3)`
      ).bind(crypto.randomUUID(), firstVariant, now).run();
    }
    // Note: the captured advance is NOT refunded here (no provider call in
    // cron context); staff refund it via POST /api/staff/orders/[id]/cancel,
    // which now accepts already-cancelled partially_paid orders.

    cancelledOrders += 1;
  }

  return { cancelledOrders, releasedReservations };
}
