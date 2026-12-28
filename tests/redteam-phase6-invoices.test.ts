import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createInvoice } from '../src/lib/invoices';

const MIGRATIONS = resolve('./db/migrations');

class Statement {
  values: any[] = [];
  constructor(public harness: any, public sql: string) {}
  bind(...values: any[]) { this.values = values; return this; }
  execute() {
    // RT-30: simulate a concurrent sale landing between createInvoice's
    // stock pre-check and its deduct batch — the guarded UPDATE then
    // matches 0 rows, which does NOT roll back a D1 batch.
    if (/SET quantity = quantity - \?1/.test(this.sql) && this.harness.simulateConcurrentSale) {
      this.harness.sqlite.exec(`UPDATE inventory_items SET quantity = 1`);
    }
    const stmt = this.harness.sqlite.prepare(this.sql);
    const args: Record<string, any> = Object.fromEntries(this.values.map((v, i) => [String(i + 1), v]));
    return /^\s*SELECT\b/i.test(this.sql) ? stmt.all(args) : stmt.run(args);
  }
  async first() { return (this.execute() as any[])[0] ?? null; }
  async all() { return { results: this.execute(), success: true }; }
  async run() { const r = this.execute() as any; return { success: true, meta: { changes: Number(r?.changes ?? 0) } }; }
}

function buildHarness(opts: { simulateConcurrentSale?: boolean } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of ['0001_initial_v6_8a_schema.sql', '0011_master_prompt_v7_gaps.sql', '0016_invoices.sql', '0017_variants_stock_generated.sql']) {
    sqlite.exec(readFileSync(resolve(MIGRATIONS, file), 'utf8'));
  }
  sqlite.exec(`
    INSERT INTO staff_users (id, email, password_hash, full_name, role, is_active, created_at, updated_at)
    VALUES ('staff-1','c@example.com','x','Cashier','manager',1,'2026-01-01','2026-01-01');
    INSERT INTO products (id, name, slug, price_paisa, status, created_at, updated_at)
    VALUES ('prod1','P','p','100000','published','2026-01-01','2026-01-01');
    INSERT INTO product_variants (id, product_id, sku, is_deleted, created_at, updated_at)
    VALUES ('v1','prod1','sku1',0,'2026-01-01','2026-01-01');
    INSERT INTO inventory_items (id, variant_id, quantity, reserved_quantity, is_available, updated_at)
    VALUES ('ii1','v1',5,0,1,'2026-01-01');
  `);
  const harness = {
    sqlite,
    simulateConcurrentSale: opts.simulateConcurrentSale ?? false,
  };
  const db: any = {
    prepare(sql: string) { return new Statement(harness, sql); },
    async batch(statements: Statement[]) {
      sqlite.exec('BEGIN');
      try {
        const out = statements.map(s => { const r = (s as any).execute() as any; return { success: true, meta: { changes: Number(r?.changes ?? 0) } }; });
        sqlite.exec('COMMIT');
        return out;
      } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
  return { harness, db };
}

const now = '2026-01-02 10:00:00';
const input = {
  idempotencyKey: 'audit-inv-1',
  cashierId: 'staff-1',
  customerName: 'Walk-in',
  customerPhone: null,
  items: [{ variantId: 'v1', quantity: 5 }],
  payments: [{ method: 'cash' as const, amountPaisa: 500000, reference: null }],
  discountPaisa: undefined,
  vatPaisa: undefined,
  notes: null,
};

describe('Phase 6 POS no-DO deduct verification (RT-30)', () => {
  it('baseline: deduct success creates the invoice', async () => {
    const { db, harness } = buildHarness();
    const result = await createInvoice({ DB: db } as any, input as any, now);
    expect(result.ok).toBe(true);
    const invoice = harness.sqlite.prepare('SELECT total_paisa FROM invoices').get() as any;
    expect(invoice).toBeDefined();
    const inv = harness.sqlite.prepare('SELECT quantity FROM inventory_items').get() as any;
    expect(inv.quantity).toBe(0);
  });

  it('a 0-change deduct must not leave a paid invoice behind', async () => {
    const { db, harness } = buildHarness({ simulateConcurrentSale: true });
    const result = await createInvoice({ DB: db } as any, input as any, now);
    expect(result).toMatchObject({ ok: false, code: 'OUT_OF_STOCK' });
    expect(harness.sqlite.prepare('SELECT COUNT(*) AS n FROM invoices').get()).toMatchObject({ n: 0 });
    expect(harness.sqlite.prepare('SELECT COUNT(*) AS n FROM invoice_items').get()).toMatchObject({ n: 0 });
    expect(harness.sqlite.prepare('SELECT quantity FROM inventory_items').get()).toMatchObject({ quantity: 1 });
  });
});
