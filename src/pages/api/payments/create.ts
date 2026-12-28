import type { APIContext } from 'astro';
import { getEnv } from '../../../lib/env';
import { nowSql } from '../../../lib/dates';
import { safeLog } from '../../../lib/pii-scrubber';
import { createPaymentCheckout } from '../../../lib/integrations/payments';
import { normalizeEmail } from '../../../lib/email-address';

export async function POST(context: APIContext): Promise<Response> {
  const env = getEnv(context);
  const now = nowSql();

  let body: any;
  try { body = await context.request.json(); } catch { return Response.json({ error: 'Invalid JSON body' }, { status: 400 }); }

  const orderId = body.order_id;
  if (!orderId) return Response.json({ error: 'Missing order_id' }, { status: 400 });

  // Master Plan §2.6: Idempotency-Key must be accepted for payment creation.
  // K-03: the key is never the row PK — a client cannot choose payments.id.
  // It is stored in a separate column with its own unique index
  // (order_id, idempotency_key), so a chosen key can only ever collide
  // within the client's own order, never with another order's payment.
  const idempotencyKey = context.request.headers.get('Idempotency-Key')?.trim() || null;
  if (idempotencyKey) {
    const existing = await env.DB.prepare(
      `SELECT id, checkout_url, invoice_id FROM payments WHERE order_id = ?1 AND idempotency_key = ?2 AND status IN ('created','pending','processing')`
    ).bind(orderId, idempotencyKey).first<{ id: string; checkout_url: string | null; invoice_id: string }>();
    if (existing && existing.checkout_url) {
      return Response.json(
        { ok: true, payment_id: existing.id, checkout_url: existing.checkout_url, invoice_id: existing.invoice_id, reused: true },
        { status: 200 }
      );
    }
  }

  const order = await env.DB.prepare(
    `SELECT id, name, email, total_paisa, advance_paisa, payment_method, payment_status FROM orders WHERE id = ?1`
  ).bind(orderId).first<{
    id: string; name: string; email: string | null; total_paisa: number;
    advance_paisa: number; payment_method: string; payment_status: string;
  }>();

  if (!order) return Response.json({ error: 'Order not found' }, { status: 404 });
  if (!['uddoktapay', 'partial_prepay'].includes(order.payment_method)) {
    return Response.json({ error: 'Order is not set for online payment' }, { status: 400 });
  }
  if (order.payment_status === 'paid' || order.payment_status === 'partially_paid') {
    return Response.json({ error: 'Order is already paid' }, { status: 409 });
  }
  if (order.payment_status !== 'created' && order.payment_status !== 'pending') {
    return Response.json({ error: 'Payment cannot be initiated for this order' }, { status: 409 });
  }

  // For partial prepay, the payment amount is the advance, not the full total
  const paymentAmountPaisa = order.payment_method === 'partial_prepay' ? order.advance_paisa : order.total_paisa;

  // Idempotency: if a usable payment already exists for this order, reuse it.
  // The partial unique index idx_payments_order_unique_active (migration 0032)
  // prevents TOCTOU races: two concurrent inserts for the same order_id with
  // active status will conflict at the index level.
  const existing = await env.DB.prepare(
    `SELECT id, invoice_id, checkout_url, status FROM payments
     WHERE order_id = ?1 AND status IN ('created','pending','processing')
     ORDER BY created_at DESC LIMIT 1`
  ).bind(orderId).first<{ id: string; invoice_id: string; checkout_url: string | null; status: string }>();

  if (existing && existing.checkout_url) {
    return Response.json(
      { ok: true, payment_id: existing.id, checkout_url: existing.checkout_url, invoice_id: existing.invoice_id, reused: true },
      { status: 200 }
    );
  }

  const paymentId = crypto.randomUUID();
  const invoiceId = crypto.randomUUID();
  // N-28: the provider requires a real email. It comes from the order record
  // written at checkout, never from this request body — a caller must not be
  // able to redirect a receipt for someone else's order.
  const emailResult = normalizeEmail(order.email);
  if (!emailResult.ok) {
    return Response.json({ error: 'Order has no valid email on file', code: 'ORDER_EMAIL_MISSING' }, { status: 409 });
  }

  // RT-20: persist the local payment row BEFORE calling the provider, so a
  // created charge always has a local record to bind/reconcile against and
  // concurrent requests cannot both create provider charges (the partial
  // unique index admits exactly one active row; losers reuse it).
  const insertResult = await env.DB.prepare(
    `INSERT OR IGNORE INTO payments (id, order_id, invoice_id, provider, amount_paisa, status, idempotency_key, created_at, updated_at)
     VALUES (?1, ?2, ?3, 'uddoktapay', ?4, 'created', ?5, ?6, ?6)`
  ).bind(paymentId, orderId, invoiceId, paymentAmountPaisa, idempotencyKey, now).run();

  if (insertResult.meta.changes === 0) {
    const conflictRow = await env.DB.prepare(
      `SELECT id, checkout_url, invoice_id FROM payments
       WHERE order_id = ?1 AND status IN ('created','pending','processing')
       ORDER BY created_at DESC LIMIT 1`
    ).bind(orderId).first<{ id: string; checkout_url: string | null; invoice_id: string }>();
    if (conflictRow?.checkout_url) {
      return Response.json(
        { ok: true, payment_id: conflictRow.id, checkout_url: conflictRow.checkout_url, invoice_id: conflictRow.invoice_id, reused: true },
        { status: 200 }
      );
    }
    return Response.json({ error: 'Payment creation already in progress', code: 'PAYMENT_IN_PROGRESS' }, { status: 409 });
  }

  const checkout = await createPaymentCheckout(env, {
    // RT-20b: metadata.payment_id must be the local invoice_id — the binder
    // looks payments up by invoice_id. Passing the row PK here made every
    // charge created via this endpoint unbindable (PAYMENT_NOT_FOUND).
    paymentId: invoiceId,
    invoiceId,
    amountPaisa: paymentAmountPaisa,
    customerName: order.name,
    customerEmail: emailResult.email,
    customerPhone: body.customer_phone ?? '',
    orderId,
    type: order.payment_method === 'partial_prepay' ? 'partial_prepay' : 'full',
    // Callback URLs are built solely from the trusted configured site origin.
    // body.redirect_url / body.cancel_url were caller-controlled and are no
    // longer honoured.
    redirectUrl: `${env.PUBLIC_SITE_URL}/api/payments/callback`,
    webhookUrl: `${env.PUBLIC_SITE_URL}/api/payments/webhook`,
    cancelUrl: `${env.PUBLIC_SITE_URL}/checkout`,
  });

  if (!checkout.ok || !checkout.paymentUrl) {
    safeLog.error('[payments/create] provider error', { body: checkout.rawResponse, errorCode: checkout.errorCode, provider: checkout.provider });
    await env.DB.prepare(
      `UPDATE payments SET status = 'failed', updated_at = ?2 WHERE invoice_id = ?1 AND status = 'created'`
    ).bind(invoiceId, now).run().catch(() => {});
    return Response.json({ error: 'Payment provider error' }, { status: 502 });
  }

  await env.DB.prepare(
    `UPDATE payments SET provider = ?2, status = 'pending', checkout_url = ?3, updated_at = ?4 WHERE invoice_id = ?1 AND status = 'created'`
  ).bind(invoiceId, checkout.provider, checkout.paymentUrl, now).run();

  await env.DB.prepare(
    `UPDATE orders SET payment_status = 'pending', updated_at = ?2 WHERE id = ?1`
  ).bind(orderId, now).run();

  return Response.json({ ok: true, payment_id: paymentId, checkout_url: checkout.paymentUrl, invoice_id: invoiceId }, { status: 201 });
}
