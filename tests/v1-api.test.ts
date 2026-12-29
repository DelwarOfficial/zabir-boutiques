/**
 * v1 Agent API (/api/v1/*) — API-key authentication and the product,
 * inventory, order and settings surfaces.
 *
 * The database is a fresh in-memory SQLite with ALL migrations replayed
 * in order (the same first-run path production would take), so schema
 * and triggers match reality. Auth runs the real validateApiKey path
 * (HMAC key hash + pepper) exactly as the Worker does.
 */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { env } from './stubs/cloudflare-workers';
import { generateApiKey, hashApiKey } from '../src/lib/api-keys';

class Statement {
  values: any[] = [];
  constructor(public db: SqlD1, public sql: string) {}
  bind(...values: any[]) { this.values = values; return this; }
  execute() {
    const stmt = this.db.sqlite.prepare(this.sql);
    const args: Record<string, any> = Object.fromEntries(this.values.map((v, i) => [String(i + 1), v]));
    return /^\s*(SELECT|PRAGMA)\b/i.test(this.sql) ? stmt.all(args) : stmt.run(args);
  }
  async first() { return (this.execute() as any[])[0] ?? null; }
  async all() { return { results: this.execute(), success: true }; }
  async run() { const r = this.execute() as any; return { success: true, meta: { changes: Number(r?.changes ?? 0) } }; }
}

class SqlD1 {
  sqlite = new DatabaseSync(':memory:');
  prepare(sql: string) { return new Statement(this, sql); }
  async batch(statements: Statement[]) {
    this.sqlite.exec('BEGIN');
    try {
      const out = statements.map((s) => {
        const r = (s as any).execute() as any;
        return { success: true, meta: { changes: Number(r?.changes ?? 0) } };
      });
      this.sqlite.exec('COMMIT');
      return out;
    } catch (e) {
      this.sqlite.exec('ROLLBACK');
      throw e;
    }
  }
}

const PEPPER = 'v1-test-pepper';

function buildDb(): SqlD1 {
  const db = new SqlD1();
  const dir = resolve('./db/migrations');
  const files = readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
  for (const file of files) {
    db.sqlite.exec(readFileSync(resolve(dir, file), 'utf8'));
  }
  return db;
}

function makeContext(method: string, path: string, options: { body?: unknown; headers?: Record<string, string>; params?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  let body: BodyInit | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
    body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }
  return {
    request: new Request(`https://zabirboutiques.com${path}`, { method, headers, body }),
    params: options.params ?? {},
  } as any;
}

async function insertApiKey(db: SqlD1, name: string, scopes: string[]): Promise<string> {
  const { raw, prefix } = generateApiKey();
  const hash = await hashApiKey(raw, PEPPER);
  await db.sqlite.prepare(
    `INSERT INTO api_keys (id, name, key_hash, key_prefix, permissions, scopes_json, is_revoked, environment, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 'test', datetime('now'), datetime('now'))`
  ).run(crypto.randomUUID(), name, hash, prefix, JSON.stringify(scopes), JSON.stringify(scopes));
  return raw;
}

let db: SqlD1;
let fullKey: string;
let readKey: string;
let ordersKey: string;

beforeEach(async () => {
  db = buildDb();
  // Category + staff approver + a product/variant/stock to adjust.
  db.sqlite.exec(`
    INSERT INTO categories (id, name, slug, is_active, sort_order, created_at, updated_at)
    VALUES ('cat-1', 'Test Collection', 'test-collection', 1, 1, datetime('now'), datetime('now'));
    INSERT INTO staff_users (id, email, password_hash, full_name, role, is_active, created_at, updated_at)
    VALUES ('staff-approver', 'approver@zabirboutiques.com', 'x', 'Approver', 'owner', 1, datetime('now'), datetime('now'));
    INSERT INTO products (id, name, slug, price_paisa, status, created_at, updated_at)
    VALUES ('prod-1', 'Existing Product', 'existing-product', 100000, 'published', datetime('now'), datetime('now'));
    INSERT INTO product_variants (id, product_id, sku, created_at, updated_at)
    VALUES ('var-1', 'prod-1', 'EXISTING-SKU', datetime('now'), datetime('now'));
    INSERT INTO inventory_items (id, variant_id, quantity, updated_at)
    VALUES ('inv-1', 'var-1', 5, datetime('now'));
    INSERT INTO orders (id, order_number, phone, name, address, subtotal_paisa, delivery_paisa, total_paisa,
      payment_method, payment_status, fraud_decision, status, created_at, updated_at)
    VALUES ('order-1', 'ZB-1001', '+8801000000000', 'Test Customer', 'Dhaka', 100000, 7000, 107000,
      'cod', 'pending', 'approved', 'pending_review', datetime('now'), datetime('now'));
  `);
  fullKey = await insertApiKey(db, 'agent-full', ['products:read', 'products:write', 'media:write', 'inventory:write', 'orders:read', 'settings:read']);
  readKey = await insertApiKey(db, 'agent-read', ['products:read']);
  ordersKey = await insertApiKey(db, 'agent-orders', ['orders:read']);

  for (const k of Object.keys(env as any)) delete (env as any)[k];
  (env as any).DB = db;
  (env as any).PASSWORD_PEPPER = PEPPER;
  (env as any).PUBLIC_SITE_URL = 'https://zabirboutiques.com';
});

afterEach(() => {
  for (const k of Object.keys(env as any)) delete (env as any)[k];
});

// Imported AFTER the env stub is wired per-test (handlers read env lazily).
import { GET as listProducts, POST as createProduct } from '../src/pages/api/v1/products/index';
import { GET as getProduct, PATCH as patchProduct } from '../src/pages/api/v1/products/[id]';
import { POST as adjustStock } from '../src/pages/api/v1/inventory/adjust';
import { GET as listOrders } from '../src/pages/api/v1/orders/index';
import { GET as getSettings } from '../src/pages/api/v1/settings';
import { POST as uploadMedia } from '../src/pages/api/v1/media';

const BEARER = (key: string) => ({ Authorization: `Bearer ${key}` });

describe('v1 auth gate', () => {
  it('rejects a missing key with 401', async () => {
    const res = await listProducts(makeContext('GET', '/api/v1/products'));
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.code).toBe('API_KEY_REQUIRED');
  });

  it('rejects an invalid key with 401', async () => {
    const res = await listProducts(makeContext('GET', '/api/v1/products', { headers: BEARER('zbk_unknown') }));
    expect(res.status).toBe(401);
  });

  it('rejects a valid key without the required scope with 403', async () => {
    const res = await createProduct(makeContext('POST', '/api/v1/products', { headers: BEARER(readKey), body: { name: 'X' } }));
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.code).toBe('API_SCOPE_DENIED');
  });
});

describe('v1 products', () => {
  it('creates a product with variants and stock atomically, audited as api_key', async () => {
    const res = await createProduct(makeContext('POST', '/api/v1/products', {
      headers: BEARER(fullKey),
      body: {
        name: 'Agent Created Three Piece',
        categoryId: 'cat-1',
        pricePaisa: 250000,
        status: 'published',
        variants: [{ sku: 'AGENT-SKU-1', size: 'M', stock: 3 }, { sku: 'AGENT-SKU-2', size: 'L', stock: 2 }],
      },
    }));
    const json = await res.json();
    expect(res.status).toBe(201);
    expect(json.ok).toBe(true);
    expect(json.variantIds).toHaveLength(2);

    const product = db.sqlite.prepare('SELECT name, status, created_by FROM products WHERE id = ?').get(json.productId) as any;
    expect(product.name).toBe('Agent Created Three Piece');
    expect(product.status).toBe('published');
    expect(product.created_by).toBeNull();

    const variants = db.sqlite.prepare('SELECT COUNT(*) AS n FROM product_variants WHERE product_id = ?').get(json.productId) as any;
    expect(variants.n).toBe(2);
    const stock = db.sqlite.prepare(
      'SELECT SUM(quantity) AS q FROM inventory_items WHERE variant_id IN (SELECT id FROM product_variants WHERE product_id = ?)'
    ).get(json.productId) as any;
    expect(stock.q).toBe(5);

    const audit = db.sqlite.prepare("SELECT actor_role, action FROM audit_log WHERE entity_id = ? AND action = 'product.create'").get(json.productId) as any;
    expect(audit.actor_role).toBe('api_key');

    const apiAudit = db.sqlite.prepare("SELECT provider, operation, status FROM api_audit_logs WHERE provider = 'v1' AND operation = 'v1.products.create'").get() as any;
    expect(apiAudit.status).toBe('success');
  });

  it('rejects a duplicate SKU with 409', async () => {
    const res = await createProduct(makeContext('POST', '/api/v1/products', {
      headers: BEARER(fullKey),
      body: { name: 'Dup', pricePaisa: 100, variants: [{ sku: 'EXISTING-SKU' }] },
    }));
    expect(res.status).toBe(409);
  });

  it('lists and reads back products with variants and availability', async () => {
    const list = await listProducts(makeContext('GET', '/api/v1/products?status=published', { headers: BEARER(readKey) }));
    expect(list.status).toBe(200);
    const listJson = await list.json();
    expect(listJson.products.some((p: any) => p.slug === 'existing-product')).toBe(true);

    const detail = await getProduct(makeContext('GET', '/api/v1/products/prod-1', { headers: BEARER(readKey), params: { id: 'prod-1' } }));
    expect(detail.status).toBe(200);
    const detailJson = await detail.json();
    expect(detailJson.product.id).toBe('prod-1');
    expect(detailJson.variants[0].sku).toBe('EXISTING-SKU');
    expect(detailJson.variants[0].stockQuantity).toBe(5);
  });

  it('patches a product (publish flip) with audit', async () => {
    db.sqlite.exec(`INSERT INTO products (id, name, slug, price_paisa, status, created_at, updated_at)
      VALUES ('prod-2', 'Draft Product', 'draft-product', 50000, 'draft', datetime('now'), datetime('now'))`);
    const res = await patchProduct(makeContext('PATCH', '/api/v1/products/prod-2', {
      headers: BEARER(fullKey), params: { id: 'prod-2' }, body: { status: 'published', isFeatured: true },
    }));
    expect(res.status).toBe(200);
    const row = db.sqlite.prepare('SELECT status, is_featured FROM products WHERE id = ?').get('prod-2') as any;
    expect(row.status).toBe('published');
    expect(row.is_featured).toBe(1);
  });
});

describe('v1 inventory adjust', () => {
  it('requires an idempotency key', async () => {
    const res = await adjustStock(makeContext('POST', '/api/v1/inventory/adjust', {
      headers: BEARER(fullKey), body: { variantId: 'var-1', delta: 1, reason: 'restock' },
    }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('MISSING_IDEMPOTENCY_KEY');
  });

  it('applies an increase (restock) and records stock_adjustments with NULL staff attribution', async () => {
    const res = await adjustStock(makeContext('POST', '/api/v1/inventory/adjust', {
      headers: { ...BEARER(fullKey), 'Idempotency-Key': 'idem-inc-1' },
      body: { variantId: 'var-1', delta: 4, reason: 'received' },
    }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.new_stock).toBe(9);
    const row = db.sqlite.prepare('SELECT adjusted_by FROM stock_adjustments WHERE id = ?').get('idem-inc-1') as any;
    expect(row.adjusted_by).toBeNull();
    // Replay is idempotent: same key, no double apply.
    const replay = await adjustStock(makeContext('POST', '/api/v1/inventory/adjust', {
      headers: { ...BEARER(fullKey), 'Idempotency-Key': 'idem-inc-1' },
      body: { variantId: 'var-1', delta: 4, reason: 'received' },
    }));
    expect(replay.status).toBe(200);
    const quantity = db.sqlite.prepare('SELECT quantity FROM inventory_items WHERE variant_id = ?').get('var-1') as any;
    expect(quantity.quantity).toBe(9);
  });

  it('keeps the two-person rule: a decrease needs a valid staff approver', async () => {
    const noApprover = await adjustStock(makeContext('POST', '/api/v1/inventory/adjust', {
      headers: { ...BEARER(fullKey), 'Idempotency-Key': 'idem-dec-1' },
      body: { variantId: 'var-1', delta: -2, reason: 'damage' },
    }));
    expect(noApprover.status).toBe(400);
    expect((await noApprover.json()).error).toBe('APPROVER_REQUIRED');

    const withApprover = await adjustStock(makeContext('POST', '/api/v1/inventory/adjust', {
      headers: { ...BEARER(fullKey), 'Idempotency-Key': 'idem-dec-2' },
      body: { variantId: 'var-1', delta: -2, reason: 'damage', approvedByStaffId: 'staff-approver' },
    }));
    expect(withApprover.status).toBe(200);
    const json = await withApprover.json();
    expect(json.new_stock).toBe(3);
  });
});

describe('v1 orders and settings', () => {
  it('lists orders read-only for an orders:read key', async () => {
    const res = await listOrders(makeContext('GET', '/api/v1/orders', { headers: BEARER(ordersKey) }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.orders[0].orderNumber).toBe('ZB-1001');
    expect(json.orders[0].totalPaisa).toBe(107000);
  });

  it('settings returns the migrated delivery charges (7000/12000)', async () => {
    const res = await getSettings(makeContext('GET', '/api/v1/settings', { headers: BEARER(fullKey) }));
    expect(res.status).toBe(200);
    const json = await res.json();
    const byKey = Object.fromEntries(json.settings.map((s: any) => [s.key, s.value]));
    expect(byKey['delivery_inside_dhaka_paisa']).toBe('7000');
    expect(byKey['delivery_outside_dhaka_paisa']).toBe('12000');
  });
});

describe('v1 media gate', () => {
  it('rejects a non-image file before any storage write', async () => {
    const form = new FormData();
    form.append('file', new File(['not an image'], 'notes.txt', { type: 'text/plain' }));
    form.append('product_id', 'prod-1');
    const res = await uploadMedia({ request: new Request('https://zabirboutiques.com/api/v1/media', { method: 'POST', headers: BEARER(fullKey), body: form }), params: {} } as any);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain('Invalid file type');
  });

  it('rejects a read-only key with 403', async () => {
    const form = new FormData();
    form.append('file', new File(['x'], 'x.jpg', { type: 'image/jpeg' }));
    const res = await uploadMedia({ request: new Request('https://zabirboutiques.com/api/v1/media', { method: 'POST', headers: BEARER(readKey), body: form }), params: {} } as any);
    expect(res.status).toBe(403);
  });
});
