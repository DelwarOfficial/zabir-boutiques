import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { env } from './stubs/cloudflare-workers';

vi.mock('../src/lib/payments', () => ({
  verifyUddoktaPayment: vi.fn(async () => ({ status: 'paid', transactionId: 'tx-1', paymentMethod: 'bkash', amountPaisa: 5000, metadata: { order_id: 'o1' }, rawResponse: '{}' })),
}));
vi.mock('../src/lib/integrations/uddoktapay', () => ({
  UddoktaPayClient: class {
    async refundPayment() { return { ok: true, rawResponse: '{}' }; }
  },
}));
vi.mock('../src/lib/rbac', async (importOriginal: any) => {
  const actual = await importOriginal();
  return {
    ...actual,
    requireAuth: vi.fn(async () => ({ id: 'staff-1', role: 'owner', fullName: 'Owner' })),
    requirePermission: vi.fn(),
  };
});
vi.mock('../src/lib/critical-auth', () => ({
  requireRecentStaffSession: vi.fn(async () => {}),
  CriticalAuthError: class extends Error {},
}));

import { POST as cancelOrder } from '../src/pages/api/staff/orders/[id]/cancel';

class Statement {
  values: any[] = [];
  constructor(public db: any, public sql: string) {}
  bind(...values: any[]) { this.values = values; return this; }
  execute() {
    const stmt = this.db.sqlite.prepare(this.sql);
    const args: Record<string, any> = Object.fromEntries(this.values.map((v, i) => [String(i + 1), v]));
    return /^\s*SELECT\b/i.test(this.sql) ? stmt.all(args) : stmt.run(args);
  }
  async first() { return (this.execute() as any[])[0] ?? null; }
  async all() { return { results: this.execute(), success: true }; }
  async run() { const r = this.execute() as any; return { success: true, meta: { changes: Number(r?.changes ?? 0) } }; }
}
class SqlD1 {
  sqlite = new DatabaseSync(':memory:');
  prepare(sql: string) { return new Statement(this, sql); }
  async batch(stmts: Statement[]) {
    this.sqlite.exec('BEGIN');
    try {
      const out = stmts.map(s => { const r = (s as any).execute() as any; return { success: true, meta: { changes: Number(r?.changes ?? 0) } }; });
      this.sqlite.exec('COMMIT');
      return out;
    } catch (e) { this.sqlite.exec('ROLLBACK'); throw e; }
  }
}

function fixture(paymentStatus: string, orderPaymentStatus: string, orderStatus = 'pending_review') {
  const db = new SqlD1();
  db.sqlite.exec(`
    CREATE TABLE orders (id TEXT PRIMARY KEY, status TEXT, payment_status TEXT, advance_paisa INTEGER, updated_at TEXT);
    CREATE TABLE payments (id TEXT PRIMARY KEY, order_id TEXT, invoice_id TEXT, status TEXT, transaction_id TEXT, provider_payment_method TEXT, amount_paisa INTEGER, refunded_amount_paisa INTEGER NOT NULL DEFAULT 0, updated_at TEXT, created_at TEXT);
    CREATE TABLE payment_events (id TEXT PRIMARY KEY, payment_id TEXT, invoice_id TEXT, event_type TEXT, status TEXT, raw_payload TEXT, created_at TEXT);
    CREATE TABLE order_status_history (id TEXT PRIMARY KEY, order_id TEXT, from_status TEXT, to_status TEXT, changed_by TEXT, note TEXT, created_at TEXT);
    CREATE TABLE audit_log (id TEXT PRIMARY KEY, actor_staff_id TEXT, actor_role TEXT, action TEXT, entity_type TEXT, entity_id TEXT, metadata_json TEXT, ip_address TEXT, user_agent TEXT, created_at TEXT, previous_hash TEXT, chain_hash TEXT);
    CREATE TABLE stock_reservations (id TEXT PRIMARY KEY, order_id TEXT, variant_id TEXT, quantity INTEGER, status TEXT);
    INSERT INTO orders VALUES ('o1','${orderStatus}','${orderPaymentStatus}',5000,NULL);
    INSERT INTO payments VALUES ('p1','o1','inv1','${paymentStatus}','tx-1','bkash',5000,0,NULL,'2026-01-01');
  `);
  return db;
}

afterEach(() => { for (const k of Object.keys(env as any)) delete (env as any)[k]; });

async function callCancel(db: SqlD1) {
  (env as any).DB = db;
  (env as any).UDDOKTAPAY_API_KEY = 'test-key';
  (env as any).UDDOKTAPAY_BASE_URL = 'https://invalid.example';
  const request = new Request('http://localhost/api/staff/orders/o1/cancel', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: 'customer cancelled' }),
  });
  return cancelOrder({ params: { id: 'o1' }, request } as any);
}

describe('Phase 1 partial-prepay refund selection', () => {
  it('staff cancel refunds the advance of an already-cancelled (sweeper) partially_paid order', async () => {
    const db = fixture('partially_paid', 'partially_paid', 'cancelled');
    const res = await callCancel(db);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, refund_paisa: 5000 });
    const order = db.sqlite.prepare('SELECT status,payment_status FROM orders').get() as any;
    expect(order).toMatchObject({ status: 'cancelled', payment_status: 'refunded' });
  });
  it('staff cancel refunds a partially_paid advance', async () => {
    const db = fixture('partially_paid', 'partially_paid');
    const res = await callCancel(db);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, refund_paisa: 5000 });
    const order = db.sqlite.prepare('SELECT status,payment_status FROM orders').get() as any;
    expect(order).toMatchObject({ status: 'cancelled', payment_status: 'refunded' });
    const pay = db.sqlite.prepare('SELECT status,refunded_amount_paisa FROM payments').get() as any;
    expect(pay).toMatchObject({ status: 'refunded', refunded_amount_paisa: 5000 });
  });
});
