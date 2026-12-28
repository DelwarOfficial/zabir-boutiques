import { describe, it, expect, afterEach, vi } from 'vitest';
import { POST as sendOtpEndpoint } from '../src/pages/api/me/verify-phone/send';
import { env } from './stubs/cloudflare-workers';

/**
 * RT-09 phase 9: endpoint-level SMS delivery wiring. When the operator sets
 * SMS_API_URL + SMS_API_KEY, OTP codes go to the real gateway (never in the
 * response). Unconfigured stays fail-closed 503; gateway failure surfaces as
 * 500 INTERNAL_ERROR (sendPhoneOtp invalidates the undelivered code).
 */

function fakeOtpDb() {
  const runs: Array<{ sql: string; args: unknown[] }> = [];
  const db: any = {
    prepare(sql: string) {
      const stmt: any = {
        bind(...args: unknown[]) { stmt._args = args; return stmt; },
        async first() { return { cnt: 0 }; },
        async run() { runs.push({ sql, args: stmt._args }); return { success: true, meta: { changes: 1 } }; },
      };
      return stmt;
    },
  };
  return { db, runs };
}

function post(phone = '01712345678') {
  return new Request('https://zabirboutiques.com/api/me/verify-phone/send', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone }),
  });
}

afterEach(() => {
  for (const k of Object.keys(env as any)) delete (env as any)[k];
  vi.unstubAllGlobals();
});

describe('RT-09: SMS-delivered OTP endpoint', () => {
  it('delivers the code to the configured gateway; response never contains it', async () => {
    const { db } = fakeOtpDb();
    (env as any).DB = db;
    (env as any).SMS_API_URL = 'https://sms.example.com/api?to={phone}&msg={code}';
    (env as any).SMS_API_KEY = 'gw-secret-1';
    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) });
      return new Response('{"ok":1}', { status: 200 });
    });

    const res = await sendOtpEndpoint({ request: post() } as any);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true });
    expect(body.dev_code).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('sms.example.com');
    expect(calls[0].url).toContain('8801712345678');
    expect(calls[0].url).not.toContain('{phone}');
    expect(calls[0].headers['Authorization']).toBe('Bearer gw-secret-1');
    expect(JSON.parse(calls[0].body).code).toMatch(/^\d{6}$/);
  });

  it('configured gateway failing returns INTERNAL_ERROR, not a fake success', async () => {
    const { db } = fakeOtpDb();
    (env as any).DB = db;
    (env as any).SMS_API_URL = 'https://sms.example.com/api?to={phone}&msg={code}';
    (env as any).SMS_API_KEY = 'gw-secret-1';
    vi.stubGlobal('fetch', async () => new Response('down', { status: 503 }));

    const res = await sendOtpEndpoint({ request: post() } as any);
    const body = await res.json();
    expect(res.status).toBe(500);
    expect(body).toMatchObject({ ok: false, code: 'INTERNAL_ERROR' });
  });

  it('unconfigured provider keeps the 503 PROVIDER_NOT_CONFIGURED fail-closed contract', async () => {
    const { db } = fakeOtpDb();
    (env as any).DB = db;
    const res = await sendOtpEndpoint({ request: post() } as any);
    const body = await res.json();
    expect(res.status).toBe(503);
    expect(body).toMatchObject({ ok: false, code: 'PROVIDER_NOT_CONFIGURED' });
  });
});
