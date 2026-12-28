import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { applyPaymentVerified } from '../src/lib/payments';
import { confirmReservationsForOrder } from '../src/lib/inventory';

class Statement {
  values: any[] = [];
  constructor(public db: any, public sql: string) {}
  bind(...values: any[]) { this.values = values; return this; }
  execute() {
    const stmt = this.db.sqlite.prepare(this.sql);
    const args: Record<string, any> = Object.fromEntries(this.values.map((v, i) => [String(i + 1), v]));
    const isSelect = /^\s*SELECT\b/i.test(this.sql);
    return isSelect ? stmt.all(args) : stmt.run(args);
  }
  async first() { return (this.execute() as any[])[0] ?? null; }
  async all() { return { results: this.execute(), success: true }; }
  async run() {
    const r = this.execute() as any;
    return { success: true, meta: { changes: Number(r?.changes ?? 0) } };
  }
}
class SqlD1 {
  sqlite = new DatabaseSync(':memory:');
  prepare(sql: string) { return new Statement(this, sql); }
  async batch(statements: Statement[]) {
    this.sqlite.exec('BEGIN');
    try {
      const results = statements.map(s => {
        const r = (s as any).execute() as any;
        return { success: true, meta: { changes: Number(r?.changes ?? 0) } };
      });
      this.sqlite.exec('COMMIT');
      return results;
    } catch (e) {
      this.sqlite.exec('ROLLBACK');
      throw e;
    }
  }
}

function fixture(opts: { reserved?: number; orderStatus?: string } = {}) {
  const db = new SqlD1();
  db.sqlite.exec(`
    CREATE TABLE orders (id TEXT PRIMARY KEY, total_paisa INTEGER, status TEXT, payment_status TEXT, created_at TEXT, updated_at TEXT);
    CREATE TABLE payments (id TEXT PRIMARY KEY, order_id TEXT, invoice_id TEXT UNIQUE, amount_paisa INTEGER, status TEXT, provider TEXT DEFAULT 'uddoktapay', verified_at TEXT, updated_at TEXT);
    CREATE TABLE payment_events (id TEXT PRIMARY KEY, payment_id TEXT, invoice_id TEXT, event_type TEXT, status TEXT, raw_payload TEXT, created_at TEXT, provider TEXT, provider_event_id TEXT);
    CREATE TABLE inventory_items (variant_id TEXT PRIMARY KEY, quantity INTEGER, reserved_quantity INTEGER, sold_quantity INTEGER NOT NULL DEFAULT 0, updated_at TEXT);
    CREATE TABLE stock_reservations (id TEXT PRIMARY KEY, order_id TEXT, variant_id TEXT, quantity INTEGER, status TEXT, release_requested_at TEXT, updated_at TEXT);
    CREATE TABLE low_stock_alerts (id TEXT PRIMARY KEY, variant_id TEXT, message TEXT, created_at TEXT);
    CREATE TABLE stock_adjustments (id TEXT PRIMARY KEY, variant_id TEXT, delta INTEGER, reason TEXT, adjusted_by TEXT, created_at TEXT);
    CREATE TABLE order_status_history (id TEXT PRIMARY KEY, order_id TEXT, from_status TEXT, to_status TEXT, changed_by TEXT, note TEXT, created_at TEXT);
    INSERT INTO orders VALUES ('order-a',10000,'${opts.orderStatus ?? 'pending_review'}','pending','2026-12-28 10:00:00',NULL);
    INSERT INTO payments(id,order_id,invoice_id,amount_paisa,status) VALUES ('payment-a','order-a','invoice-a',10000,'pending');
    INSERT INTO inventory_items VALUES ('variant-a',10,${opts.reserved ?? 2},0,NULL);
    INSERT INTO stock_reservations(id,order_id,variant_id,quantity,status) VALUES ('res-a','order-a','variant-a',1,'active');
  `);
  return db;
}
const now = '2026-12-28 11:00:00';
const verified = { amountPaisa: 10000, metadata: { order_id: 'order-a' }, rawResponse: '{}' };
const inv = (db: SqlD1) => db.sqlite.prepare('SELECT reserved_quantity,sold_quantity FROM inventory_items').get() as any;
const orderStatus = (db: SqlD1) => (db.sqlite.prepare('SELECT status FROM orders').get() as any).status;
const resStatus = (db: SqlD1) => (db.sqlite.prepare('SELECT status FROM stock_reservations').get() as any).status;

describe('Phase 1 money/stock integrity', () => {
  it('concurrent duplicate verified payment deducts stock exactly once', async () => {
    const db = fixture({ reserved: 2 });
    const results = await Promise.all([
      applyPaymentVerified({ DB: db } as any, 'invoice-a', verified, now),
      applyPaymentVerified({ DB: db } as any, 'invoice-a', verified, now),
    ]);
    expect(results.every(r => r.ok)).toBe(true);
    expect(results.filter(r => r.ok && !r.alreadyProcessed)).toHaveLength(1);
    expect(inv(db)).toMatchObject({ reserved_quantity: 1, sold_quantity: 1 });
    expect(orderStatus(db)).toBe('payment_verified');
    expect(resStatus(db)).toBe('confirmed');
  });

  it('rejected inventory deduction does not confirm reservation or mark payment_verified', async () => {
    const db = fixture({ reserved: 0 });
    const result = await applyPaymentVerified({ DB: db } as any, 'invoice-a', verified, now);
    expect(result).toMatchObject({ ok: true, status: 'paid_over_allocated' });
    expect(orderStatus(db)).toBe('paid_over_allocated');
    expect(inv(db)).toMatchObject({ reserved_quantity: 0, sold_quantity: 0 });
    expect(resStatus(db)).not.toBe('confirmed');
  });

  it('failed staff confirm leaves order pending and reservation active', async () => {
    const db = fixture({ reserved: 0 });
    const extra = db.prepare("UPDATE orders SET status='staff_confirmed' WHERE id=?1").bind('order-a') as any;
    const result = await confirmReservationsForOrder({ DB: db } as any, 'order-a', now, [extra]);
    expect(result.ok).toBe(false);
    expect(orderStatus(db)).toBe('pending_review');
    expect(resStatus(db)).toBe('active');
    expect(inv(db)).toMatchObject({ reserved_quantity: 0, sold_quantity: 0 });
  });

  it('successful staff confirm moves reserved->sold once and applies order flip', async () => {
    const db = fixture({ reserved: 2 });
    const extra = db.prepare("UPDATE orders SET status='staff_confirmed', updated_at=?2 WHERE id=?1 AND status='pending_review'").bind('order-a', now) as any;
    const result = await confirmReservationsForOrder({ DB: db } as any, 'order-a', now, [extra]);
    expect(result.ok).toBe(true);
    expect(orderStatus(db)).toBe('staff_confirmed');
    expect(resStatus(db)).toBe('confirmed');
    expect(inv(db)).toMatchObject({ reserved_quantity: 1, sold_quantity: 1 });
  });

  it('late verified payment on a cancelled order is rejected, not reported paid', async () => {
    const db = fixture({ reserved: 0, orderStatus: 'cancelled' });
    const result = await applyPaymentVerified({ DB: db } as any, 'invoice-a', verified, now);
    expect(result.ok).toBe(false);
    expect(orderStatus(db)).toBe('cancelled');
    expect(inv(db)).toMatchObject({ sold_quantity: 0 });
  });
});
