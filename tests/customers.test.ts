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
  it('migration 0073 exists with backfill + rollback', () => {
    expect(existsSync('db/migrations/0073_customers_backfill.sql')).toBe(true);
    expect(existsSync('db/migrations/rollback/0073_rollback_customers_backfill.sql')).toBe(true);
    const sql = readFileSync('db/migrations/0073_customers_backfill.sql', 'utf8');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS customers');
    expect(sql).toContain('FROM orders o');
  });
  it('checkout imports the upsert', () => {
    expect(readFileSync('src/pages/api/checkout.ts', 'utf8')).toContain('upsertCustomerFromOrder');
  });
});
