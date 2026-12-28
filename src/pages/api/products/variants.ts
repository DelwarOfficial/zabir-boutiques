import type { APIContext } from 'astro';
import { getEnv } from '../../../lib/env';

/**
 * GET /api/products/variants?productId=… — real, orderable variants for a
 * product (RT-07). Supersedes the PDP selector's fabricated size/color
 * options: every returned id exists in D1 with a published product and a
 * non-deleted variant, priced authoritatively, with availability computed
 * as quantity - reserved - sold.
 */
export async function GET(context: APIContext): Promise<Response> {
  const env = getEnv(context);
  const productId = context.url.searchParams.get('productId')?.trim() ?? '';
  if (!productId) {
    return Response.json({ ok: false, code: 'MISSING_PRODUCT_ID', variants: [] }, { status: 400 });
  }
  const rows = await env.DB.prepare(
    `SELECT v.id, v.size, v.color,
            COALESCE(v.price_paisa, p.price_paisa) AS price_paisa,
            COALESCE(i.quantity, 0) - COALESCE(i.reserved_quantity, 0) - COALESCE(i.sold_quantity, 0) AS available
     FROM product_variants v
     JOIN products p ON p.id = v.product_id
     LEFT JOIN inventory_items i ON i.variant_id = v.id
     WHERE v.product_id = ?1 AND v.is_deleted = 0 AND p.status = 'published'
     ORDER BY v.size, v.color, v.created_at`,
  ).bind(productId).all<{
    id: string; size: string | null; color: string | null; price_paisa: number; available: number;
  }>();

  const variants = (rows.results ?? []).map((r) => ({
    id: r.id,
    size: r.size ?? 'One Size',
    color: r.color ?? 'Default',
    availableQuantity: Math.max(0, r.available ?? 0),
    pricePaisa: r.price_paisa,
  }));
  return Response.json({ ok: true, variants });
}
