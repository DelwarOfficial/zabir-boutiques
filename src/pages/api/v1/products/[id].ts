/**
 * GET   /api/v1/products/:id  [products:read]  — product + variants + images
 * PATCH /api/v1/products/:id  [products:write] — update product fields/status
 *
 * PATCH mirrors the staff panel's update logic (slug conflict check,
 * category validation, status whitelist, __UNCHANGED__ sentinels).
 */
import type { APIContext } from 'astro';
import { requireV1Scope, v1AuditActor } from '../../../../lib/v1-auth';
import { writeCriticalAuditLog, clientIp, userAgent } from '../../../../lib/audit';
import { nowSql } from '../../../../lib/dates';

type ProductStatus = 'draft' | 'published' | 'archived';

interface ProductUpdateBody {
  name?: string;
  slug?: string;
  description?: string | null;
  categoryId?: string | null;
  pricePaisa?: number;
  comparePricePaisa?: number | null;
  status?: ProductStatus;
  isFeatured?: boolean;
  metaTitle?: string | null;
  metaDescription?: string | null;
}

function slugify(value: string): string {
  return value.toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 200) || 'untitled';
}

function cleanNullable(value: unknown, max: number): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  return text.slice(0, max);
}

export async function GET(context: APIContext): Promise<Response> {
  const auth = await requireV1Scope(context, 'products:read', 'v1.products.get');
  if ('error' in auth) return auth.error;

  const { id } = context.params;
  if (!id) return Response.json({ ok: false, error: 'Product ID is required' }, { status: 400 });

  const product = await auth.auth.env.DB.prepare(
    `SELECT p.id, p.name, p.slug, p.description, p.category_id, c.slug AS category_slug,
            p.price_paisa, p.compare_price_paisa, p.status, p.is_featured,
            p.meta_title, p.meta_description, p.created_at, p.updated_at
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.id = ?1`
  ).bind(id).first<{
    id: string; name: string; slug: string; description: string | null;
    category_id: string | null; category_slug: string | null;
    price_paisa: number | null; compare_price_paisa: number | null;
    status: ProductStatus; is_featured: number;
    meta_title: string | null; meta_description: string | null;
    created_at: string; updated_at: string;
  }>();
  if (!product) return Response.json({ ok: false, error: 'Product not found' }, { status: 404 });

  const variants = await auth.auth.env.DB.prepare(
    `SELECT v.id, v.sku, v.size, v.color, v.price_paisa,
            MAX(0, COALESCE(i.quantity, 0) - COALESCE(i.reserved_quantity, 0) - COALESCE(i.sold_quantity, 0)) AS available_quantity,
            COALESCE(i.quantity, 0) AS stock_quantity
     FROM product_variants v
     LEFT JOIN inventory_items i ON i.variant_id = v.id
     WHERE v.product_id = ?1 AND v.is_deleted = 0
     ORDER BY v.created_at ASC`
  ).bind(id).all<{
    id: string; sku: string; size: string | null; color: string | null;
    price_paisa: number | null; available_quantity: number; stock_quantity: number;
  }>();

  const images = await auth.auth.env.DB.prepare(
    `SELECT id, r2_key, alt_text, sort_order, is_compressed
     FROM product_images WHERE product_id = ?1 ORDER BY sort_order ASC, created_at ASC`
  ).bind(id).all<{ id: string; r2_key: string; alt_text: string | null; sort_order: number; is_compressed: number }>();

  return Response.json({
    ok: true,
    product: {
      id: product.id, name: product.name, slug: product.slug,
      description: product.description, categoryId: product.category_id,
      categorySlug: product.category_slug,
      pricePaisa: product.price_paisa, comparePricePaisa: product.compare_price_paisa,
      status: product.status, isFeatured: product.is_featured === 1,
      metaTitle: product.meta_title, metaDescription: product.meta_description,
      createdAt: product.created_at, updatedAt: product.updated_at,
    },
    variants: (variants.results ?? []).map((v) => ({
      id: v.id, sku: v.sku, size: v.size, color: v.color,
      pricePaisa: v.price_paisa,
      availableQuantity: v.available_quantity,
      stockQuantity: v.stock_quantity,
    })),
    images: (images.results ?? []).map((i) => ({
      id: i.id, r2Key: i.r2_key, altText: i.alt_text,
      sortOrder: i.sort_order, compressed: i.is_compressed === 1,
    })),
  });
}

export async function PATCH(context: APIContext): Promise<Response> {
  const auth = await requireV1Scope(context, 'products:write', 'v1.products.update');
  if ('error' in auth) return auth.error;
  const { env, principal } = auth.auth;

  const { id } = context.params;
  if (!id) return Response.json({ ok: false, error: 'Product ID is required' }, { status: 400 });

  const existing = await env.DB.prepare(
    `SELECT id, name, slug, status FROM products WHERE id = ?1`
  ).bind(id).first<{ id: string; name: string; slug: string; status: ProductStatus }>();
  if (!existing) return Response.json({ ok: false, error: 'Product not found' }, { status: 404 });

  let body: ProductUpdateBody;
  try {
    body = await context.request.json();
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const name = typeof body.name === 'string' ? body.name.trim() : existing.name;
  if (!name) return Response.json({ ok: false, error: 'Product name is required' }, { status: 400 });
  if (name.length > 500) return Response.json({ ok: false, error: 'Product name too long (max 500 chars)' }, { status: 400 });

  let slug = typeof body.slug === 'string' && body.slug.trim() ? slugify(body.slug) : existing.slug;
  if (!slug) slug = slugify(name);
  const slugConflict = await env.DB.prepare(
    `SELECT 1 FROM products WHERE slug = ?1 AND id != ?2`
  ).bind(slug, id).first();
  if (slugConflict) return Response.json({ ok: false, error: 'Slug already exists' }, { status: 409 });

  const categoryId = body.categoryId === undefined ? undefined : cleanNullable(body.categoryId, 64);
  if (categoryId) {
    const category = await env.DB.prepare(
      `SELECT slug FROM categories WHERE id = ?1 AND is_active = 1`
    ).bind(categoryId).first<{ slug: string }>();
    if (!category) return Response.json({ ok: false, error: 'Invalid category' }, { status: 400 });
    if (category.slug === 'shoes') {
      const variants = await env.DB.prepare('SELECT size, color FROM product_variants WHERE product_id = ?1 AND is_deleted = 0')
        .bind(id).all<{ size: string | null; color: string | null }>();
      const error = validateShoeVariants(variants.results ?? []);
      if (error) return Response.json({ ok: false, error }, { status: 400 });
    }
  }

  const status = body.status ?? existing.status;
  if (!['draft', 'published', 'archived'].includes(status)) {
    return Response.json({ ok: false, error: 'Invalid product status' }, { status: 400 });
  }

  const pricePaisa = body.pricePaisa;
  if (pricePaisa !== undefined && (!Number.isFinite(pricePaisa) || pricePaisa < 0)) {
    return Response.json({ ok: false, error: 'pricePaisa must be a non-negative number' }, { status: 400 });
  }
  const comparePricePaisa = body.comparePricePaisa;
  if (comparePricePaisa !== undefined && comparePricePaisa !== null && (!Number.isFinite(comparePricePaisa) || comparePricePaisa < 0)) {
    return Response.json({ ok: false, error: 'comparePricePaisa must be null or a non-negative number' }, { status: 400 });
  }

  const now = nowSql();
  await env.DB.prepare(
    `UPDATE products
     SET name = ?2,
         slug = ?3,
         description = COALESCE(?4, description),
         category_id = CASE WHEN ?5 = '__UNCHANGED__' THEN category_id ELSE ?5 END,
         price_paisa = COALESCE(?6, price_paisa),
         compare_price_paisa = CASE WHEN ?7 = '__UNCHANGED__' THEN compare_price_paisa ELSE ?7 END,
         status = ?8,
         is_featured = COALESCE(?9, is_featured),
         meta_title = CASE WHEN ?10 = '__UNCHANGED__' THEN meta_title ELSE ?10 END,
         meta_description = CASE WHEN ?11 = '__UNCHANGED__' THEN meta_description ELSE ?11 END,
         updated_at = ?12
     WHERE id = ?1`
  ).bind(
    id,
    name,
    slug,
    body.description === undefined ? null : cleanNullable(body.description, 10000),
    categoryId === undefined ? '__UNCHANGED__' : categoryId,
    pricePaisa === undefined ? null : Math.floor(pricePaisa),
    comparePricePaisa === undefined ? '__UNCHANGED__' : (comparePricePaisa === null ? null : Math.floor(comparePricePaisa)),
    status,
    body.isFeatured === undefined ? null : (body.isFeatured ? 1 : 0),
    body.metaTitle === undefined ? '__UNCHANGED__' : cleanNullable(body.metaTitle, 500),
    body.metaDescription === undefined ? '__UNCHANGED__' : cleanNullable(body.metaDescription, 1000),
    now,
  ).run();

  await writeCriticalAuditLog(env.DB, {
    ...v1AuditActor(principal),
    action: 'product.update',
    entityType: 'product',
    entityId: id,
    metadata: { ...v1AuditActor(principal).metadata, changed: Object.keys(body).filter((k) => (body as Record<string, unknown>)[k] !== undefined) },
    ipAddress: clientIp(context.request),
    userAgent: userAgent(context.request),
  });

  return Response.json({ ok: true, id, slug, status });
}
import { validateShoeVariants } from '../../../../lib/shoe-variants';
