import { describe, expect, it, afterEach } from 'vitest';
import { parseCheckoutCart } from '../src/lib/checkout-pricing';
import { reconcilePendingPayments } from '../src/lib/maintenance/reconciliation';
import { sendPhoneOtp } from '../src/lib/phone-verification';
import { POST as sendOtpEndpoint } from '../src/pages/api/me/verify-phone/send';
import { env } from './stubs/cloudflare-workers';

function fakeOtpDb() {
  const inserts: any[] = [];
  const db: any = {
    prepare(_sql: string) {
      const stmt: any = {
        bind(...args: any[]) { stmt._args = args; return stmt; },
        async first() { return { cnt: 0 }; },
        async run() { inserts.push(stmt._args); return { success: true, meta: { changes: 1 } }; },
      };
      return stmt;
    },
  };
  return { db, inserts };
}

afterEach(() => {
  for (const k of Object.keys(env as any)) delete (env as any)[k];
});

describe('Phase 0 containment', () => {
  it('public checkout parser rejects staff-only in_store method', () => {
    const parsed = parseCheckoutCart({
      cart: [{ variant_id: 'v1', quantity: 3 }],
      payment_method: 'in_store',
    });
    expect(parsed).toMatchObject({ code: 'INVALID_PAYMENT_METHOD' });
  });

  it('reconciliation stale-window binds are chronological (abandoned < stale)', async () => {
    const binds: any[][] = [];
    const db: any = {
      prepare(sql: string) {
        const stmt: any = {
          bind(...args: any[]) { stmt._args = args; return stmt; },
          async all() {
            if (sql.includes('FROM orders o')) {
              binds.push(stmt._args);
              return { results: [{ order_id: 'o1', invoice_id: 'inv1', provider: 'uddoktapay' }] };
            }
            return { results: [] };
          },
          async first() { return null; },
          async run() { return { success: true, meta: { changes: 0 } }; },
        };
        return stmt;
      },
      async batch() { return []; },
    };
    await reconcilePendingPayments(
      { DB: db, UDDOKTAPAY_API_KEY: '', UDDOKTAPAY_BASE_URL: 'https://invalid.example' } as any,
      '2026-12-28 11:00:00',
    );
    expect(binds).toHaveLength(1);
    expect(binds[0][0] < binds[0][1]).toBe(true);
  });

  it('OTP send fails closed when no delivery provider is configured', async () => {
    const { db, inserts } = fakeOtpDb();
    const res = await sendPhoneOtp(db, '01712345678');
    expect(res).toMatchObject({ ok: false, code: 'PROVIDER_NOT_CONFIGURED' });
    expect(inserts).toHaveLength(0);
  });

  it('OTP send uses injected delivery callback and never returns the code', async () => {
    const { db, inserts } = fakeOtpDb();
    let delivered: string | null = null;
    const res = await sendPhoneOtp(db, '01712345678', {
      deliver: async (_phone: string, code: string) => { delivered = code; return true; },
    });
    expect(res.ok).toBe(true);
    expect(delivered).toMatch(/^\d{6}$/);
    expect(inserts).toHaveLength(1);
    if (res.ok) expect(res.dev_code).toBeUndefined();
  });

  it('OTP endpoint never returns dev_code on a production host, even with ALLOW flag', async () => {
    const { db } = fakeOtpDb();
    (env as any).DB = db;
    (env as any).ALLOW_DEV_PHONE_OTP = '1';
    const prodReq = new Request('https://zabirboutiques.com/api/me/verify-phone/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '01712345678' }),
    });
    const prodRes = await sendOtpEndpoint({ request: prodReq } as any);
    const prodBody = await prodRes.json();
    expect(prodRes.status).toBe(503);
    expect(prodBody.dev_code).toBeUndefined();

    const localReq = new Request('http://localhost:4321/api/me/verify-phone/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '01712345678' }),
    });
    const localRes = await sendOtpEndpoint({ request: localReq } as any);
    const localBody = await localRes.json();
    expect(localRes.status).toBe(200);
    expect(localBody.dev_code).toMatch(/^\d{6}$/);
  });
});
