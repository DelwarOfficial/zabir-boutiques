#!/usr/bin/env node
/**
 * Zabir Boutiques MCP server [v1]
 *
 * Exposes the store's /api/v1 agent API as MCP tools so a local agent
 * can manage the live catalog: products, images, inventory, orders and
 * settings. All traffic goes through the app's own pipeline (R2 upload,
 * compression queue, inventory DO, audit trail) — never direct D1.
 *
 * Configuration (environment):
 *   ZB_BASE_URL  Store base URL. Default: https://zabirboutiques.com
 *   ZB_API_KEY   A zbk_... API key created in the staff panel
 *                (Staff → API Code) with the scopes this server needs:
 *                products:read, products:write, media:write,
 *                inventory:write, orders:read, settings:read.
 *
 * Transport: stdio (for a local agent config, see docs/mcp-server.md).
 */
import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const BASE_URL = (process.env.ZB_BASE_URL ?? 'https://zabirboutiques.com').replace(/\/$/, '');
const API_KEY = process.env.ZB_API_KEY;

if (!API_KEY || !API_KEY.startsWith('zbk_')) {
  console.error('ZB_API_KEY is missing or not a zbk_ key. Create one in the staff panel (Staff → API Code) with scopes: products:read, products:write, media:write, inventory:write, orders:read, settings:read — then set ZB_API_KEY in the MCP server config.');
  process.exit(1);
}

class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function api(path: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON body */ }
  if (!res.ok) {
    const code = json?.code ?? json?.error ?? `HTTP_${res.status}`;
    const detail = typeof code === 'string' ? code : JSON.stringify(code);
    if (res.status === 403) {
      throw new ApiError(res.status, detail, `Scope denied (${detail}). Ask the owner to add the missing scope to this API key in the staff panel (Staff → API Code).`);
    }
    if (res.status === 401) {
      throw new ApiError(res.status, detail, 'API key rejected (invalid or revoked). Check ZB_API_KEY.');
    }
    if (res.status === 429) {
      throw new ApiError(res.status, detail, 'Rate limited. Wait a minute and retry.');
    }
    throw new ApiError(res.status, detail, json?.error ?? detail);
  }
  return json;
}

const server = new McpServer({ name: 'zabir-boutiques', version: '1.0.0' });

const jsonOut = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] });

// ── Products ────────────────────────────────────────────────────────

server.registerTool('zb_list_products', {
  description: 'List catalog products (newest first). Filter by status: draft | published | archived.',
  inputSchema: z.object({
    status: z.enum(['draft', 'published', 'archived']).optional(),
    limit: z.number().int().min(1).max(100).default(20),
    offset: z.number().int().min(0).default(0),
  }),
}, async ({ status, limit, offset }) => {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (status) qs.set('status', status);
  return jsonOut(await api(`/api/v1/products?${qs}`));
});

server.registerTool('zb_get_product', {
  description: 'Get one product with its variants (sku, size, color, stock, available) and images (r2 keys).',
  inputSchema: z.object({ productId: z.string().min(1) }),
}, async ({ productId }) => jsonOut(await api(`/api/v1/products/${encodeURIComponent(productId)}`)));

server.registerTool('zb_create_product', {
  description: 'Create a product with variants and initial stock. pricePaisa is integer paisa (৳100 = 10000). At least one variant with a unique SKU is required. status defaults to draft — publish with zb_update_product after images are uploaded.',
  inputSchema: z.object({
    name: z.string().min(1).max(500),
    pricePaisa: z.number().int().min(0),
    categoryId: z.string().optional(),
    description: z.string().max(10000).optional(),
    slug: z.string().max(200).optional(),
    status: z.enum(['draft', 'published']).default('draft'),
    isFeatured: z.boolean().default(false),
    comparePricePaisa: z.number().int().min(0).optional(),
    variants: z.array(z.object({
      sku: z.string().min(1).max(100),
      size: z.string().max(50).optional(),
      color: z.string().max(50).optional(),
      pricePaisa: z.number().int().min(0).optional(),
      stock: z.number().int().min(0).default(0),
    })).min(1),
  }),
}, async (body) => jsonOut(await api('/api/v1/products', { method: 'POST', body: JSON.stringify(body) })));

server.registerTool('zb_update_product', {
  description: 'Update a product: fields, status (draft | published | archived), featured flag, category, prices. Use status:"published" to publish a draft.',
  inputSchema: z.object({
    productId: z.string().min(1),
    name: z.string().min(1).max(500).optional(),
    slug: z.string().max(200).optional(),
    description: z.string().max(10000).nullable().optional(),
    categoryId: z.string().nullable().optional(),
    pricePaisa: z.number().int().min(0).optional(),
    comparePricePaisa: z.number().int().min(0).nullable().optional(),
    status: z.enum(['draft', 'published', 'archived']).optional(),
    isFeatured: z.boolean().optional(),
    metaTitle: z.string().max(500).nullable().optional(),
    metaDescription: z.string().max(1000).nullable().optional(),
  }),
}, async ({ productId, ...patch }) => jsonOut(await api(`/api/v1/products/${encodeURIComponent(productId)}`, { method: 'PATCH', body: JSON.stringify(patch) })));

// ── Images ──────────────────────────────────────────────────────────

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
};

server.registerTool('zb_upload_product_image', {
  description: 'Upload a local image file (JPEG/PNG/WebP/GIF/AVIF, max 20MB) to a product. The store compresses and thumbnails it automatically. Upload images BEFORE publishing the product.',
  inputSchema: z.object({
    productId: z.string().min(1),
    filePath: z.string().min(1).describe('Absolute or repo-relative path of the image file on this machine'),
    altText: z.string().max(500).optional(),
  }),
}, async ({ productId, filePath, altText }) => {
  let bytes: Buffer;
  try {
    bytes = readFileSync(filePath);
  } catch (err) {
    throw new ApiError(400, 'FILE_NOT_READABLE', `Could not read ${filePath}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const mime = MIME_BY_EXT[extname(filePath).toLowerCase()];
  if (!mime) {
    throw new ApiError(400, 'UNSUPPORTED_IMAGE_TYPE', `Unsupported image type "${extname(filePath)}". Allowed: JPEG, PNG, WebP, GIF, AVIF.`);
  }
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), basename(filePath));
  form.append('product_id', productId);
  if (altText) form.append('alt_text', altText);
  return jsonOut(await api('/api/v1/media', { method: 'POST', body: form }));
});

// ── Inventory ───────────────────────────────────────────────────────

server.registerTool('zb_adjust_stock', {
  description: 'Adjust a variant\'s stock by delta (non-zero integer). reason: received | correction | return | damage | theft | sample | transfer_in | transfer_out | other. Stock DECREASES require approvedByStaffId — an active staff member\'s id (two-person rule). An idempotency key is generated per call; pass your own to make retries safe.',
  inputSchema: z.object({
    variantId: z.string().min(1),
    delta: z.number().int().refine((d) => d !== 0, 'delta must be non-zero'),
    reason: z.enum(['received', 'correction', 'return', 'damage', 'theft', 'sample', 'transfer_in', 'transfer_out', 'other']),
    notes: z.string().max(1000).optional(),
    approvedByStaffId: z.string().optional().describe('Required when delta is negative'),
    idempotencyKey: z.string().optional(),
  }),
}, async ({ idempotencyKey, ...body }) => {
  const key = idempotencyKey ?? randomUUID();
  return jsonOut(await api('/api/v1/inventory/adjust', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(body),
  }));
});

// ── Orders & settings ───────────────────────────────────────────────

server.registerTool('zb_list_orders', {
  description: 'List orders (newest first), read-only. status: pending_review | pending_payment | payment_verified | paid_over_allocated | staff_confirmed | packing | shipped | delivered | returned | cancelled | refunded.',
  inputSchema: z.object({
    status: z.string().optional(),
    limit: z.number().int().min(1).max(100).default(20),
    offset: z.number().int().min(0).default(0),
  }),
}, async ({ status, limit, offset }) => {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (status) qs.set('status', status);
  return jsonOut(await api(`/api/v1/orders?${qs}`));
});

server.registerTool('zb_get_settings', {
  description: 'Read store + commerce settings: delivery charges, COD limits, contact details, social links.',
  inputSchema: z.object({}),
}, async () => jsonOut(await api('/api/v1/settings')));

// ── Run ─────────────────────────────────────────────────────────────

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('zabir-mcp failed to start:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
