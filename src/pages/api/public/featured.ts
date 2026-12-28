/**
 * GET /api/public/featured (L4) — latest 8 published products for the
 * homepage featured strip, hydrated client-side so the landing reflects new
 * products within minutes instead of waiting for a rebuild.
 * Cached at the edge (s-maxage 300 + SWR 600); no PII.
 */
import type { APIContext } from 'astro';
import { getEnv } from '../../../lib/env';
import { collectionPhotoForSeed } from '../../../data/storefront-photos';

export async function GET(context: APIContext): Promise<Response> {
  const env = getEnv(context);
  try {
    const rows = await env.DB.prepare(
      `SELECT p.slug, p.name, p.price_paisa,
              (SELECT pi.r2_key FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.sort_order LIMIT 1) AS image_url
       FROM products p WHERE p.status = 'published'
       ORDER BY p.created_at DESC LIMIT 8`
    ).all<{ slug: string; name: string; price_paisa: number; image_url: string | null }>();

    const products = (rows.results ?? []).map((p) => {
      const photo = p.image_url ? collectionPhotoForSeed(p.image_url) : undefined;
      return {
        slug: p.slug,
        name: p.name,
        priceTaka: Math.floor(p.price_paisa / 100),
        imageUrl: photo?.src ?? (p.image_url ? `/cdn-cgi/image/width=400,quality=80,fit=cover,format=webp/${p.image_url}` : '/assets/product-zb-stitch.svg'),
        ...(photo && { collectionPhoto: true }),
      };
    });

    return new Response(JSON.stringify({ ok: true, products }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300, s-maxage=300, stale-while-revalidate=600' },
    });
  } catch {
    return Response.json({ ok: false, products: [] }, { status: 500 });
  }
}
