/**
 * POST /api/me/consent — marketing opt-in captured at the order-success
 * moment (L3). Spam-proofed by requiring the (phone, order_number) pair to
 * match a real order: only someone who just placed that order can grant
 * consent for that phone.
 */
import type { APIContext } from 'astro';
import { getEnv } from '../../../lib/env';
import { normalizeBangladeshPhone } from '../../../lib/phone';
import { nowSql } from '../../../lib/dates';

export async function POST(context: APIContext): Promise<Response> {
  const env = getEnv(context);
  let body: { phone?: string; order_number?: string; granted?: boolean };
  try {
    body = await context.request.json();
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const phone = normalizeBangladeshPhone(typeof body.phone === 'string' ? body.phone : '');
  const orderNumber = typeof body.order_number === 'string' ? body.order_number.trim().toUpperCase() : '';
  if (!phone.ok || !orderNumber) {
    return Response.json({ ok: false, error: 'Valid phone and order number are required.' }, { status: 400 });
  }

  try {
    const order = await env.DB.prepare(
      `SELECT id FROM orders WHERE order_number = ?1 AND phone = ?2 LIMIT 1`
    ).bind(orderNumber, phone.phone).first<{ id: string }>();
    if (!order) {
      return Response.json({ ok: false, error: 'Order not found for this phone.' }, { status: 403 });
    }

    const granted = body.granted === false ? 0 : 1;
    await env.DB.prepare(
      `INSERT INTO customer_marketing_consent (phone, order_number, granted, created_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(phone) DO UPDATE SET granted = excluded.granted, order_number = excluded.order_number, created_at = excluded.created_at`
    ).bind(phone.phone, orderNumber, granted, nowSql()).run();

    // RT-14: project into customers immediately so staff lists/detail and
    // any consent-based targeting cannot lag or invert after revocation.
    await env.DB.prepare(
      `UPDATE customers SET marketing_consent = ?2, updated_at = ?3 WHERE phone = ?1`
    ).bind(phone.phone, granted, nowSql()).run();

    return Response.json({ ok: true, granted: granted === 1 });
  } catch {
    return Response.json({ ok: false, error: 'Could not save consent.' }, { status: 500 });
  }
}
