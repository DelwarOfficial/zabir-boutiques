import { describe, expect, it, vi } from 'vitest';
import { upsertCustomerFromOrder } from '../src/lib/customers';
import { existsSync, readFileSync } from 'node:fs';

function capturingDb() {
  const calls: Array<{ sql: string; args: unknown[] }> = [];
  return {
    calls,
    db: {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            calls.push({ sql, args });
            return { run: async () => ({ success: true }) };
          },
        };
      },
    } as any,
  };
}

describe('upsertCustomerFromOrder (C1)', () => {
  it('inserts a new customer with order aggregates', async () => {
    const { db, calls } = capturingDb();
    await upsertCustomerFromOrder(db, { phone: '01712345678', name: 'Ayesha', email: 'a@b.c', totalPaisa: 500000 as any });
    expect(calls[0].sql).toContain('INSERT INTO customers');
    expect(calls[0].sql).toContain('ON CONFLICT(phone)');
    expect(calls[0].args[0]).toBe('01712345678');
    expect(calls[0].args[4]).toBe(500000);
  });

  it('increments counters on conflict and never overwrites an existing email with blank', async () => {
    const { db, calls } = capturingDb();
    await upsertCustomerFromOrder(db, { phone: '01712345678', name: 'Ayesha', email: '', totalPaisa: 300000 as any });
    expect(calls[0].sql).toMatch(/orders_count \+ 1/);
    expect(calls[0].sql).toMatch(/CASE WHEN excluded\.email != ''/);
  });

  it('swallows failures (CRM bookkeeping never fails an order)', async () => {
    const failing = {
      prepare() {
        return { bind() { return { run: async () => { throw new Error('boom'); } }; } };
      },
    } as any;
    await expect(upsertCustomerFromOrder(failing, { phone: 'x', name: 'y', totalPaisa: 1 as any })).resolves.toBeUndefined();
  });
});

describe('customers migration + wiring (C1)', () => {
  it('migrations 0073/0074 exist with backfill + rollback', () => {
    expect(existsSync('db/migrations/0073_customers_table.sql')).toBe(true);
    expect(existsSync('db/migrations/0074_customers_backfill_seed.sql')).toBe(true);
    expect(existsSync('db/migrations/rollback/0073_rollback_customers_backfill.sql')).toBe(true);
    expect(existsSync('db/migrations/rollback/0074_rollback_customers_backfill_seed.sql')).toBe(true);
    const sql = readFileSync('db/migrations/0074_customers_backfill_seed.sql', 'utf8');
    expect(sql).toContain('FROM orders o');
    const table = readFileSync('db/migrations/0073_customers_table.sql', 'utf8');
    expect(table).toContain('CREATE TABLE IF NOT EXISTS customers');
  });
  it('checkout imports the upsert', () => {
    expect(readFileSync('src/pages/api/checkout.ts', 'utf8')).toContain('upsertCustomerFromOrder');
  });
});

describe('Customer 360 staff pages (C1, Task 8)', () => {
  const list = readFileSync('src/pages/staff/customers.astro', 'utf8');
  const detail = readFileSync('src/pages/staff/customers/[phone].astro', 'utf8');
  const notes = readFileSync('src/pages/api/staff/customers/[phone]/notes.ts', 'utf8');

  it('list page: orders.view RBAC, searchable', () => {
    expect(list).toMatch(/orders\.view/);
    expect(list).toContain('FROM customers');
  });
  it('detail page: aggregates + history + consent + notes (CSRF-fetched)', () => {
    expect(detail).toContain('total_spent_paisa');
    expect(detail).toContain('customer_marketing_consent');
    expect(detail).toContain('zb-csrf');
    expect(detail).toContain('/notes');
  });
  it('notes endpoint: orders.update RBAC + length cap', () => {
    expect(notes).toMatch(/orders\.update/);
    expect(notes).toMatch(/slice\(0, 2000\)/);
  });
});
