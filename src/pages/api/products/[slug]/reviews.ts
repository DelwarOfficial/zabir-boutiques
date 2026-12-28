/**
 * GET  /api/products/[slug]/reviews — approved reviews (public, newest 20).
 * POST /api/products/[slug]/reviews — order-verified submission (C2):
 *   the (phone, order_number) pair must match a DELIVERED order that contains
 *   this product; the review lands as 'pending' for staff moderation.
 */
import type { APIContext } from 'astro';
import { getEnv } from '../../../../lib/env';
import { normalizeBangladeshPhone } from '../../../../lib/phone';
import { nowSql } from '../../../../lib/dates';

export async function GET(context: APIContext): Promise<Response> {
  const env = getEnv(context);
  const slug = context.params.slug;
  if (typeof slug !== 'string' || !slug) {
    return Response.json({ ok: false, error: 'Not found' }, { status: 404 });
  }
  try {
    const product = await env.DB.prepare(
      `SELECT id FROM products WHERE slug = ?1 AND status = 'published'`
    ).bind(slug).first<{ id: string }>();
    if (!product) return Response.json({ ok: false, error: 'Not found' }, { status: 404 });

    const rows = await env.DB.prepare(
      `SELECT name, rating, body, created_at FROM product_reviews
       WHERE product_id = ?1 AND status = 'approved'
       ORDER BY created_at DESC LIMIT 20`
    ).bind(product.id).all<{ name: string; rating: number; body: string; created_at: string }>();

    const reviews = (rows.results ?? []).map((r) => ({ name: r.name, rating: r.rating, body: r.body, createdAt: r.created_at }));
    const average = reviews.length ? Math.round((reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) * 10) / 10 : null;
    return Response.json({ ok: true, reviews, average });
  } catch {
    return Response.json({ ok: false, error: 'Could not load reviews.' }, { status: 500 });
  }
}

export async function POST(context: APIContext): Promise<Response> {
  const env = getEnv(context);
  const slug = context.params.slug;
  if (typeof slug !== 'string' || !slug) {
    return Response.json({ ok: false, error: 'Not found' }, { status: 404 });
  }

  let body: { phone?: string; order_number?: string; rating?: number; body?: string; name?: string };
  try {
    body = await context.request.json();
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const phone = normalizeBangladeshPhone(typeof body.phone === 'string' ? body.phone : '');
  const orderNumber = typeof body.order_number === 'string' ? body.order_number.trim().toUpperCase() : '';
  const rating = typeof body.rating === 'number' && Number.isInteger(body.rating) ? body.rating : 0;
  const text = typeof body.body === 'string' ? body.body.trim().slice(0, 1000) : '';
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : 'Customer';

  if (!phone.ok || !orderNumber || rating < 1 || rating > 5 || text.length < 4) {
    return Response.json({ ok: false, error: 'Valid phone, order number, rating (1-5) and a short review are required.' }, { status: 400 });
  }

  try {
    const product = await env.DB.prepare(
      `SELECT id FROM products WHERE slug = ?1 AND status = 'published'`
    ).bind(slug).first<{ id: string }>();
    if (!product) return Response.json({ ok: false, error: 'Not found' }, { status: 404 });

    // Verified purchase: phone+order pair, delivered, and containing this product.
    const order = await env.DB.prepare(
      `SELECT o.id FROM orders o
       WHERE o.order_number = ?1 AND o.phone = ?2 AND o.status = 'delivered' LIMIT 1`
    ).bind(orderNumber, phone.phone).first<{ id: string }>();
    if (!order) {
      return Response.json({ ok: false, error: 'Review a delivered order that contains this product.' }, { status: 403 });
    }

    const contains = await env.DB.prepare(
      `SELECT 1 FROM order_items oi
       JOIN product_variants pv ON pv.id = oi.variant_id
       WHERE oi.order_id = ?1 AND pv.product_id = ?2 LIMIT 1`
    ).bind(order.id, product.id).first<{ 1: number }>();
    if (!contains) {
      return Response.json({ ok: false, error: 'This order does not contain this product.' }, { status: 403 });
    }

    const insert = await env.DB.prepare(
      `INSERT INTO product_reviews (id, product_id, order_id, phone, name, rating, body, status, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pending', ?8)`
    ).bind(crypto.randomUUID(), product.id, order.id, phone.phone, name, rating, text, nowSql()).run();

    if (!insert.success) {
      return Response.json({ ok: false, error: 'Could not save review.' }, { status: 500 });
    }
    return Response.json({ ok: true, status: 'pending', message: 'Review submitted — it will appear after moderation.' });
  } catch (err) {
    const message = err instanceof Error && err.message.includes('UNIQUE') ? 'This order already reviewed this product.' : 'Could not save review.';
    return Response.json({ ok: false, error: message }, { status: err instanceof Error && err.message.includes('UNIQUE') ? 409 : 500 });
  }
}
