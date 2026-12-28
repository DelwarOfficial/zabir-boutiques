/**
 * POST /api/me/verify-phone/send [v7.1]
 * Send a phone verification OTP. Rate-limited to 3 per phone per 10 minutes.
 * In development, the OTP code is returned in the response.
 */
import type { APIContext } from 'astro';
import { getEnv } from '../../../../lib/env';
import { sendPhoneOtp } from '../../../../lib/phone-verification';
import { deliverPhoneOtpSms, getSmsProviderConfig, type SmsProviderConfig } from '../../../../lib/sms-provider';

export async function POST(context: APIContext): Promise<Response> {
  const env = getEnv(context);

  let body: { phone?: string };
  try {
    body = await context.request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body.phone) {
    return Response.json({ ok: false, code: 'PHONE_REQUIRED' }, { status: 400 });
  }

  // RT-09: dev codes are a local-development convenience only. On any
  // non-localhost host the endpoint fails closed (503) until a real SMS
  // provider is wired in — returning codes to anonymous callers in
  // production would let anyone verify any phone number.
  const host = new URL(context.request.url).hostname;
  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const allowDevCode = isLocalHost && (env as unknown as { ALLOW_DEV_PHONE_OTP?: string }).ALLOW_DEV_PHONE_OTP === '1';
  // RT-09 phase 9: when SMS_API_URL + SMS_API_KEY are configured, real SMS
  // delivery is used. Unconfigured keeps the 503 fail-closed behavior; a
  // configured-but-failing gateway surfaces as INTERNAL_ERROR (the OTP row
  // is invalidated by sendPhoneOtp so the undelivered code cannot be guessed).
  const smsConfig: SmsProviderConfig | null = getSmsProviderConfig(env as unknown as Record<string, string>);
  const deliver = smsConfig ? (phone: string, code: string) => deliverPhoneOtpSms(smsConfig, phone, code) : undefined;
  const result = await sendPhoneOtp(env.DB, body.phone, { allowDevCode, deliver });
  if (!result.ok) {
    const status = result.code === 'INVALID_PHONE' ? 400 : result.code === 'RATE_LIMITED' ? 429 : result.code === 'PROVIDER_NOT_CONFIGURED' ? 503 : 500;
    return Response.json({ ok: false, code: result.code }, { status });
  }

  const response: Record<string, unknown> = { ok: true, ttl_seconds: result.ttl_seconds };
  // In dev mode (no SMS provider), include the code so the flow is testable
  if (result.dev_code) response.dev_code = result.dev_code;

  return Response.json(response);
}
