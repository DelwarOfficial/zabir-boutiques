/**
 * GET /api/v1/orders  [orders:read]  — paginated order list
 *
 * Read-only order view for the agent: identity, money and state fields
 * only. No mutations exist on this surface — order state changes stay
 * on the staff panel.
 */
import type { APIContext } from 'astro';
import { requireV1Scope } from '../../../../lib/v1-auth';

const ORDER_STATUSES = new Set([
  'pending_review', 'pending_payment', 'payment_verified', 'paid_over_allocated',
  'staff_confirmed', 'packing', 'shipped', 'delivered',
  'returned', 'cancelled', 'refunded',
]);

export async function GET(context: APIContext): Promise<Response> {
  const auth = await requireV1Scope(context, 'orders:read', 'v1.orders.list');
  if ('error' in auth) return auth.error;

  const url = new URL(context.request.url);
  const status = url.searchParams.get('status');
  const limitRaw = Number(url.searchParams.get('limit') ?? 20);
  const offsetRaw = Number(url.searchParams.get('offset') ?? 0);
  const limit = Number.isSafeInteger(limitRaw) && limitRaw > 0 && limitRaw <= 100 ? limitRaw : 20;
  const offset = Number.isSafeInteger(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;

  const statusFilter = status && ORDER_STATUSES.has(status) ? status : null;

  const stmt = statusFilter
    ? auth.auth.env.DB.prepare(
      `SELECT o.id, o.order_number, o.phone, o.name, o.total_paisa, o.delivery_paisa,
              o.status, o.payment_status, o.payment_method, o.shipping_zone,
              o.created_at, o.updated_at,
              (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS item_count
       FROM orders o
       WHERE o.status = ?3
       ORDER BY o.created_at DESC
       LIMIT ?1 OFFSET ?2`
      ).bind(limit, offset, statusFilter)
    : auth.auth.env.DB.prepare(
      `SELECT o.id, o.order_number, o.phone, o.name, o.total_paisa, o.delivery_paisa,
              o.status, o.payment_status, o.payment_method, o.shipping_zone,
              o.created_at, o.updated_at,
              (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS item_count
       FROM orders o
       ORDER BY o.created_at DESC
       LIMIT ?1 OFFSET ?2`
      ).bind(limit, offset);

  const rows = await stmt.all<{
    id: string; order_number: string; phone: string; name: string;
    total_paisa: number; delivery_paisa: number;
    status: string; payment_status: string; payment_method: string;
    shipping_zone: string | null; created_at: string; updated_at: string;
    item_count: number;
  }>();

  const orders = (rows.results ?? []).map((o) => ({
    id: o.id,
    orderNumber: o.order_number,
    phone: o.phone,
    customerName: o.name,
    totalPaisa: o.total_paisa,
    deliveryPaisa: o.delivery_paisa,
    status: o.status,
    paymentStatus: o.payment_status,
    paymentMethod: o.payment_method,
    shippingZone: o.shipping_zone,
    itemCount: o.item_count,
    createdAt: o.created_at,
    updatedAt: o.updated_at,
  }));

  return Response.json({ ok: true, orders, limit, offset });
}
