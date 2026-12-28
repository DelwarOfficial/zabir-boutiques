import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from './stubs/cloudflare-workers';

vi.hoisted(() => {
  (globalThis as any).__phase4order = [];
  (globalThis as any).__phase4provider = [];
});
const order: string[] = (globalThis as any).__phase4order;
const providerInputs: any[] = (globalThis as any).__phase4provider;
vi.mock('../src/lib/integrations/payments', () => ({
  createPaymentCheckout: vi.fn(async (envArg: any, input: any) => {
    (globalThis as any).__phase4order.push('provider');
    (globalThis as any).__phase4provider.push(input);
    return { ok: true, provider: 'uddoktapay', paymentUrl: 'https://pay.example/checkout', rawResponse: '{}' };
  }),
}));

import { releaseCouponUsageAtomic } from '../src/lib/money';
import { reserveVariants } from '../src/lib/inventory';
import { POST as createPayment } from '../src/pages/api/payments/create';

afterEach(() => {
  order.length = 0;
  providerInputs.length = 0;
  for (const k of Object.keys(env as any)) delete (env as any)[k];
});

describe('Phase 4 coupon release atomicity', () => {
  it('a transient decrement failure leaves a retryable claim (no lost slot)', async () => {
    const state = { used: 1, claim: true, failNextUpdate: true };
    const db: any = {
      prepare(sql: string) {
        const stmt: any = {
          bind() { return stmt; },
          async run() {
            if (sql.includes('DELETE FROM checkout_idempotency_coupon_claims')) {
              if (!state.claim) return { meta: { changes: 0 } };
              state.claim = false;
              return { meta: { changes: 1 } };
            }
            if (sql.includes('INTO checkout_idempotency_coupon_claims') && !sql.includes('DELETE')) {
              state.claim = true;
              return { meta: { changes: 1 } };
            }
            if (sql.includes('UPDATE coupons')) {
              if (state.failNextUpdate) { state.failNextUpdate = false; throw new Error('transient D1 failure'); }
              if (state.used > 0) { state.used -= 1; return { meta: { changes: 1 } }; }
              return { meta: { changes: 0 } };
            }
            return { meta: { changes: 0 } };
          },
        };
        return stmt;
      },
    };
    const claim = { code: 'LAST', claimToken: 'tok-1' };
    const first = await releaseCouponUsageAtomic(db, 'key-1', claim);
    expect(first).toBe(false);
    expect(state).toMatchObject({ used: 1, claim: true });
    const second = await releaseCouponUsageAtomic(db, 'key-1', claim);
    expect(second).toBe(true);
    expect(state).toMatchObject({ used: 0, claim: false });
  });
});

describe('Phase 4 reservation sync failure', () => {
  it('DO sync failure after D1 commit does not strand or fail the reservation', async () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(`CREATE TABLE inventory_items (variant_id TEXT PRIMARY KEY, quantity INTEGER, reserved_quantity INTEGER, sold_quantity INTEGER NOT NULL DEFAULT 0, is_available INTEGER DEFAULT 1, updated_at TEXT);
      INSERT INTO inventory_items VALUES ('v1',10,0,0,1,NULL);`);
    class Stmt {
      values: any[] = [];
      constructor(public sql: string) {}
      bind(...v: any[]) { this.values = v; return this; }
      execute() {
        const stmt = sqlite.prepare(this.sql);
        const args: Record<string, any> = Object.fromEntries(this.values.map((v, i) => [String(i + 1), v]));
        return /^\s*SELECT\b/i.test(this.sql) ? stmt.all(args) : stmt.run(args);
      }
      async first() { return (this.execute() as any[])[0] ?? null; }
      async all() { return { results: this.execute(), success: true }; }
      async run() { const r = this.execute() as any; return { success: true, meta: { changes: Number(r?.changes ?? 0) } }; }
    }
    const db: any = {
      prepare: (sql: string) => new Stmt(sql),
      batch: async (stmts: Stmt[]) => {
        sqlite.exec('BEGIN');
        try {
          const out = stmts.map(s => { const r = (s as any).execute() as any; return { success: true, meta: { changes: Number(r?.changes ?? 0) } }; });
          sqlite.exec('COMMIT');
          return out;
        } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
      },
    };
    const ns: any = {
      idFromName: (x: string) => x,
      get: () => ({
        fetch: async (url: string) => {
          if (url.endsWith('/sync')) throw new Error('DO sync unavailable');
          return Response.json({ ok: true, reservationId: 'r1', available: 9 });
        },
      }),
    };
    const result = await reserveVariants({ DB: db, VARIANT_INVENTORY_DO: ns }, [{ variantId: 'v1', qty: 1 }], '2026-12-28 11:00:00');
    expect(result.ok).toBe(true);
    const row = sqlite.prepare('SELECT reserved_quantity FROM inventory_items').get() as any;
    expect(row.reserved_quantity).toBe(1);
  });
});

describe('Phase 4 payments/create ordering', () => {
  it('persists the local payment before calling the provider and binds metadata to invoice_id', async () => {
    const db: any = {
      prepare(sql: string) {
        const stmt: any = {
          bind(...args: any[]) { stmt._args = args; return stmt; },
          async first() {
            if (sql.includes('FROM orders')) return { id: 'o1', name: 'N', email: 'a@b.com', total_paisa: 10000, advance_paisa: 10000, payment_method: 'uddoktapay', payment_status: 'pending' };
            return null;
          },
          async run() {
            if (sql.includes('INTO payments')) order.push('db-insert');
            return { success: true, meta: { changes: 1 } };
          },
        };
        return stmt;
      },
    };
    (env as any).DB = db;
    (env as any).PUBLIC_SITE_URL = 'https://zabirboutiques.com';
    const req = new Request('http://localhost/api/payments/create', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: 'o1' }),
    });
    const res = await createPayment({ request: req } as any);
    expect(res.status).toBe(201);
    expect(order.indexOf('db-insert')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('db-insert')).toBeLessThan(order.indexOf('provider'));
    expect(providerInputs[0].paymentId).toBe(providerInputs[0].invoiceId);
  });

  it('buy-now persists the resolved payment method', () => {
    const src = readFileSync(resolve('src/pages/api/buy-now/submit.ts'), 'utf8');
    const insertStart = src.indexOf('insertReservedOrderWithRetry(env.DB, {');
    const insertBlock = src.slice(insertStart, insertStart + 900);
    expect(insertBlock).toContain('payment_method: resolvedPaymentMethod');
  });

  it('fraud-audit consumer uses the verified confirm helper', () => {
    const src = readFileSync(resolve('src/queues/consumers.ts'), 'utf8');
    expect(src).not.toContain('confirmReservedVariants');
    expect(src).toContain('confirmReservationsForOrder');
  });
});
