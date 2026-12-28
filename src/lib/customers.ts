/**
 * Customer CRM upsert (C1): every order path (guest checkout, buy-now, POS)
 * feeds the customers table so staff Customer 360 stays current.
 * Replaces PII-safely: only aggregates + latest name/email.
 */
import type { Paisa } from './money';

export async function upsertCustomerFromOrder(
  db: { prepare(sql: string): { bind(...args: unknown[]): { run(): Promise<{ success: boolean }> } } },
  order: { phone: string; name: string; email?: string | null; totalPaisa: Paisa; createdAt?: string },
): Promise<void> {
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const createdAt = order.createdAt ?? now;
  const email = (order.email ?? '').trim();
  try {
    await db.prepare(
      `INSERT INTO customers (phone, name, email, first_order_at, last_order_at, orders_count, total_spent_paisa, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?4, 1, ?5, ?4, ?4)
       ON CONFLICT(phone) DO UPDATE SET
         name = excluded.name,
         email = CASE WHEN excluded.email != '' THEN excluded.email ELSE customers.email END,
         last_order_at = excluded.last_order_at,
         orders_count = orders_count + 1,
         total_spent_paisa = total_spent_paisa + excluded.total_spent_paisa,
         updated_at = excluded.updated_at`
    ).bind(order.phone, order.name, email, createdAt, order.totalPaisa).run();
    // RT-14: keep the duplicated consent flag projected from the consent
    // ledger (latest row wins) so grants/revocations after the one-time
    // backfill are reflected in staff lists.
    await db.prepare(
      `UPDATE customers SET marketing_consent = COALESCE(
         (SELECT granted FROM customer_marketing_consent WHERE phone = ?1 ORDER BY created_at DESC LIMIT 1),
         marketing_consent)
       WHERE phone = ?1`
    ).bind(order.phone).run();
  } catch {
    // CRM bookkeeping must never fail an order; staff backfill can repair.
  }
}
