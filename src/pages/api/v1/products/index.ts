/**
 * GET  /api/v1/products  [products:read]  — paginated catalog list
 * POST /api/v1/products  [products:write] — create product + variants + stock
 *
 * The v1 agent API mirrors the staff panel's product pipeline exactly
 * (validation, slug dedupe, SKU uniqueness, atomic variant + inventory
 * insert) so agent-created catalog rows are indistinguishable from
 * staff-created ones. Actor is the API key, recorded in audit_log.
 */
import type { APIContext } from 'astro';
import { requireV1Scope, v1AuditActor } from '../../../../lib/v1-auth';
import { writeCriticalAuditLog, clientIp, userAgent } from '../../../../lib/audit';
import { nowSql } from '../../../../lib/dates';
import type { CreateProductInput, CreateProductResult } from '../../../../types/product';

function slugify(name: string): string {
  return name.toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 200) || 'untitled';
}

async function skuExists(db: D1Database, sku: string): Promise<boolean> {
  const row = await db.prepare('SELECT 1 FROM product_variants WHERE sku = ?1 AND is_deleted = 0').bind(sku).first();
  return !!row;
}

export async function GET(context: APIContext): Promise<Response> {
  const auth = await requireV1Scope(context, 'products:read', 'v1.products.list');
  if ('error' in auth) return auth.error;

  const url = new URL(context.request.url);
  const status = url.searchParams.get('status');
  const limitRaw = Number(url.searchParams.get('limit') ?? 20);
  const offsetRaw = Number(url.searchParams.get('offset') ?? 0);
  const limit = Number.isSafeInteger(limitRaw) && limitRaw > 0 && limitRaw <= 100 ? limitRaw : 20;
  const offset = Number.isSafeInteger(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;

  const statusFilter = status === 'draft' || status === 'published' || status === 'archived' ? status : null;

  const stmt = statusFilter
    ? auth.auth.env.DB.prepare(
      `SELECT p.id, p.slug, p.name, p.status, p.price_paisa, p.compare_price_paisa,
              c.slug AS category_slug, p.is_featured, p.created_at, p.updated_at,
              (SELECT COUNT(*) FROM product_variants v WHERE v.product_id = p.id AND v.is_deleted = 0) AS variant_count
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.status = ?3
       ORDER BY p.created_at DESC
       LIMIT ?1 OFFSET ?2`
      ).bind(limit, offset, statusFilter)
    : auth.auth.env.DB.prepare(
      `SELECT p.id, p.slug, p.name, p.status, p.price_paisa, p.compare_price_paisa,
              c.slug AS category_slug, p.is_featured, p.created_at, p.updated_at,
              (SELECT COUNT(*) FROM product_variants v WHERE v.product_id = p.id AND v.is_deleted = 0) AS variant_count
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       ORDER BY p.created_at DESC
       LIMIT ?1 OFFSET ?2`
      ).bind(limit, offset);

  const rows = await stmt.all<{
    id: string; slug: string; name: string; status: string; price_paisa: number | null;
    compare_price_paisa: number | null; category_slug: string | null; is_featured: number;
    created_at: string; updated_at: string; variant_count: number;
  }>();

  const products = (rows.results ?? []).map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    status: r.status,
    pricePaisa: r.price_paisa,
    comparePricePaisa: r.compare_price_paisa,
    categorySlug: r.category_slug,
    isFeatured: r.is_featured === 1,
    variantCount: r.variant_count,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  return Response.json({ ok: true, products, limit, offset });
}

export async function POST(context: APIContext): Promise<Response> {
  const auth = await requireV1Scope(context, 'products:write', 'v1.products.create');
  if ('error' in auth) return auth.error;
  const { env, principal } = auth.auth;
  const now = nowSql();

  let body: CreateProductInput;
  try { body = await context.request.json(); } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const name = (body.name ?? '').trim();
  if (!name) return Response.json({ ok: false, error: 'Product name is required' }, { status: 400 });
  if (name.length > 500) return Response.json({ ok: false, error: 'Product name too long (max 500 chars)' }, { status: 400 });

  const description = body.description?.trim() || null;
  if (description && description.length > 10000) return Response.json({ ok: false, error: 'Description too long (max 10000 chars)' }, { status: 400 });

  const categoryId = body.categoryId?.trim() || null;
  let categorySlug: string | undefined;
  if (categoryId) {
    const cat = await env.DB.prepare('SELECT slug FROM categories WHERE id = ?1 AND is_active = 1').bind(categoryId).first<{ slug: string }>();
    if (!cat) return Response.json({ ok: false, error: 'Invalid category' }, { status: 400 });
    categorySlug = cat.slug;
  }

  let slug = slugify(body.slug ?? body.name);
  if (!slug) slug = slugify(name);
  if (slug.length > 200) slug = slug.slice(0, 200);
  const existingSlug = await env.DB.prepare('SELECT 1 FROM products WHERE slug = ?1').bind(slug).first();
  if (existingSlug) slug = slug + '-' + Date.now().toString(36);

  const rawPrice = body.pricePaisa;
  const pricePaisa = Number.isFinite(rawPrice) && rawPrice >= 0 ? Math.floor(rawPrice) : null;
  if (pricePaisa === null) return Response.json({ ok: false, error: 'Valid price_paisa is required (>= 0)' }, { status: 400 });

  const rawCompare = body.comparePricePaisa;
  const comparePricePaisa = rawCompare != null && Number.isFinite(rawCompare) && rawCompare >= 0 ? Math.floor(rawCompare) : null;

  const status: 'draft' | 'published' = body.status === 'published' ? 'published' : 'draft';
  const isFeatured = body.isFeatured === true ? 1 : 0;

  const metaTitle = body.metaTitle?.trim() || null;
  const metaDescription = body.metaDescription?.trim() || null;
  if (metaTitle && metaTitle.length > 500) return Response.json({ ok: false, error: 'Meta title too long (max 500 chars)' }, { status: 400 });
  if (metaDescription && metaDescription.length > 1000) return Response.json({ ok: false, error: 'Meta description too long (max 1000 chars)' }, { status: 400 });

  const variants = Array.isArray(body.variants) ? body.variants : [];
  if (variants.length === 0) return Response.json({ ok: false, error: 'At least one variant is required' }, { status: 400 });
  if (categorySlug === 'shoes') {
    const error = validateShoeVariants(variants);
    if (error) return Response.json({ ok: false, error }, { status: 400 });
  }

  for (const [i, v] of variants.entries()) {
    const sku = (v.sku ?? '').trim();
    if (!sku) return Response.json({ ok: false, error: `Variant ${i + 1}: SKU is required` }, { status: 400 });
    if (sku.length > 100) return Response.json({ ok: false, error: `Variant ${i + 1}: SKU too long (max 100 chars)'` }, { status: 400 });
    if (v.size && v.size.length > 50) return Response.json({ ok: false, error: `Variant ${i + 1}: Size too long (max 50 chars)` }, { status: 400 });
    if (v.color && v.color.length > 50) return Response.json({ ok: false, error: `Variant ${i + 1}: Color too long (max 50 chars)` }, { status: 400 });
  }

  const skus = variants.map(v => v.sku.trim().toUpperCase());
  const uniqueSkus = new Set(skus);
  if (uniqueSkus.size !== skus.length) return Response.json({ ok: false, error: 'Duplicate SKUs in request' }, { status: 400 });

  for (const sku of uniqueSkus) {
    const exists = await skuExists(env.DB, sku);
    if (exists) return Response.json({ ok: false, error: `SKU "${sku}" already exists` }, { status: 409 });
  }

  const productId = crypto.randomUUID();
  const variantRows = variants.map(v => ({
    id: crypto.randomUUID(),
    sku: v.sku.trim().toUpperCase(),
    size: v.size?.trim() || null,
    color: v.color?.trim() || null,
    pricePaisa: v.pricePaisa != null && Number.isFinite(v.pricePaisa) && v.pricePaisa > 0 ? Math.floor(v.pricePaisa) : null,
    stock: Number.isFinite(v.stock) && v.stock >= 0 ? Math.floor(v.stock) : 0,
  }));

  try {
    const stmts: D1PreparedStatement[] = [
      env.DB.prepare(
        `INSERT INTO products (id, name, slug, description, category_id, price_paisa, compare_price_paisa, status, is_featured, meta_title, meta_description, created_by, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL, ?12, ?12)`
      ).bind(productId, name, slug, description, categoryId, pricePaisa, comparePricePaisa, status, isFeatured, metaTitle, metaDescription, now),
    ];

    for (const v of variantRows) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO product_variants (id, product_id, sku, size, color, price_paisa, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)`
        ).bind(v.id, productId, v.sku, v.size, v.color, v.pricePaisa, now)
      );
      stmts.push(
        env.DB.prepare(
          `INSERT INTO inventory_items (id, variant_id, quantity, updated_at)
           VALUES (?1, ?2, ?3, ?4)`
        ).bind(crypto.randomUUID(), v.id, v.stock, now)
      );
    }

    await env.DB.batch(stmts, { atomic: true });

    const variantIds = variantRows.map(v => v.id);

    await writeCriticalAuditLog(env.DB, {
      ...v1AuditActor(principal),
      action: 'product.create',
      entityType: 'product',
      entityId: productId,
      metadata: {
        ...v1AuditActor(principal).metadata,
        name, slug, pricePaisa, status,
        variantCount: variantRows.length,
        variantIds,
        categoryId,
      },
      ipAddress: clientIp(context.request),
      userAgent: userAgent(context.request),
    });

    const result: CreateProductResult = { ok: true, productId, variantIds };
    return Response.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof Error && err.message?.includes('UNIQUE constraint')) {
      return Response.json({ ok: false, error: 'SKU already exists', code: 'DUPLICATE_SKU' }, { status: 409 });
    }
    return Response.json({ ok: false, error: 'Internal server error' }, { status: 500 });
  }
}
import { validateShoeVariants } from '../../../../lib/shoe-variants';
