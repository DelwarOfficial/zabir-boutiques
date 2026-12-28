import { describe, it, expect } from 'vitest';
import {
  getSmsProviderConfig,
  renderSmsRequest,
  deliverPhoneOtpSms,
} from '../src/lib/sms-provider';

const baseEnv = { SMS_API_URL: 'https://sms.example.com/send?to={phone}&text={code}', SMS_API_KEY: 'sk-live-123' };

describe('RT-09: env-driven SMS provider', () => {
  it('returns null unless BOTH SMS_API_URL and SMS_API_KEY are set (fail-closed activation)', () => {
    expect(getSmsProviderConfig({})).toBeNull();
    expect(getSmsProviderConfig({ SMS_API_URL: 'https://x' })).toBeNull();
    expect(getSmsProviderConfig({ SMS_API_KEY: 'k' })).toBeNull();
    expect(getSmsProviderConfig({ SMS_API_URL: '', SMS_API_KEY: 'k' })).toBeNull();
    expect(getSmsProviderConfig(baseEnv)).toMatchObject({ url: baseEnv.SMS_API_URL, apiKey: 'sk-live-123' });
  });

  it('reads optional auth header and scheme overrides', () => {
    const cfg = getSmsProviderConfig({ ...baseEnv, SMS_API_AUTH_HEADER: 'X-API-Key', SMS_API_AUTH_SCHEME: '' });
    expect(cfg).toMatchObject({ authHeader: 'X-API-Key', authScheme: '' });
  });

  it('renders URL placeholders {phone} and {code} without leaking them anywhere else', () => {
    const cfg = getSmsProviderConfig(baseEnv)!;
    const req = renderSmsRequest(cfg, '8801712345678', '123456');
    expect(req.url).toBe('https://sms.example.com/send?to=8801712345678&text=123456');
    expect(req.url).not.toContain('{phone}');
    expect(req.url).not.toContain('{code}');
  });

  it('sends Authorization: Bearer <key> by default and a JSON body with phone, code and message', () => {
    const cfg = getSmsProviderConfig(baseEnv)!;
    const req = renderSmsRequest(cfg, '8801712345678', '123456');
    expect(req.headers['Authorization']).toBe('Bearer sk-live-123');
    const body = JSON.parse(req.body);
    expect(body).toMatchObject({ phone: '8801712345678', code: '123456' });
    expect(body.message).toContain('123456');
  });

  it('supports custom auth header and empty scheme (X-API-Key style gateways)', () => {
    const cfg = getSmsProviderConfig({ ...baseEnv, SMS_API_AUTH_HEADER: 'X-API-Key', SMS_API_AUTH_SCHEME: '' })!;
    const req = renderSmsRequest(cfg, '8801712345678', '123456');
    expect(req.headers['X-API-Key']).toBe('sk-live-123');
    expect(req.headers['Authorization']).toBeUndefined();
  });

  it('supports custom message template with {code} substitution', () => {
    const cfg = getSmsProviderConfig({ ...baseEnv, SMS_API_MESSAGE_TEMPLATE: 'Your ZB verification code: {code}. Do not share.' })!;
    const req = renderSmsRequest(cfg, '8801712345678', '123456');
    expect(JSON.parse(req.body).message).toBe('Your ZB verification code: 123456. Do not share.');
  });

  it('delivers via HTTP and reports success on 2xx', async () => {
    const cfg = getSmsProviderConfig(baseEnv)!;
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const ok = await deliverPhoneOtpSms(cfg, '8801712345678', '654321', async (url, init) => {
      calls.push({ url, init });
      return new Response('{}', { status: 200 });
    });
    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('8801712345678');
  });

  it('fails closed on non-2xx, network errors and unconfigured provider', async () => {
    const cfg = getSmsProviderConfig(baseEnv)!;
    expect(await deliverPhoneOtpSms(cfg, '8801712345678', '654321', async () => new Response('err', { status: 500 }))).toBe(false);
    expect(await deliverPhoneOtpSms(cfg, '8801712345678', '654321', async () => { throw new Error('boom'); })).toBe(false);
    expect(await deliverPhoneOtpSms(null, '8801712345678', '654321', async () => new Response('{}', { status: 200 }))).toBe(false);
  });

  it('aborts slow provider responses instead of hanging the request', async () => {
    const cfg = getSmsProviderConfig(baseEnv)!;
    const ok = await deliverPhoneOtpSms(cfg, '8801712345678', '654321', async (_url, init) => {
      expect(init.signal).toBeDefined();
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('timeout')));
      });
    }, 50);
    expect(ok).toBe(false);
  }, 3000);
});
