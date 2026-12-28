/**
 * RT-09 Phase 9 — env-driven SMS delivery provider for phone OTPs.
 *
 * Generic HTTP gateway adapter: works with the common Bangladeshi SMS
 * gateway shapes (Alpha Net, BulkSMSBD, MDL, custom installs) by letting
 * the operator template the URL. Activation is fail-closed: the provider
 * only engages when BOTH SMS_API_URL and SMS_API_KEY are configured;
 * otherwise the verify-phone/send endpoint keeps returning 503
 * PROVIDER_NOT_CONFIGURED (never a fake success, never a dev code).
 *
 * Env:
 *   SMS_API_URL             Required. Supports {phone} and {code} placeholders.
 *   SMS_API_KEY             Required. Sent as an auth credential.
 *   SMS_API_AUTH_HEADER     Optional (default "Authorization").
 *   SMS_API_AUTH_SCHEME     Optional (default "Bearer"). Empty string sends
 *                           the raw key (X-API-Key style gateways).
 *   SMS_API_MESSAGE_TEMPLATE Optional. {code} placeholder; sensible default.
 */

export interface SmsProviderConfig {
  url: string;
  apiKey: string;
  authHeader: string;
  authScheme: string;
  messageTemplate: string;
}

const DEFAULT_MESSAGE_TEMPLATE = 'Zabir Boutiques: your verification code is {code}. It expires in 10 minutes. Do not share it.';

type SmsEnv = {
  SMS_API_URL?: string;
  SMS_API_KEY?: string;
  SMS_API_AUTH_HEADER?: string;
  SMS_API_AUTH_SCHEME?: string;
  SMS_API_MESSAGE_TEMPLATE?: string;
};

export function getSmsProviderConfig(env: SmsEnv | undefined | null): SmsProviderConfig | null {
  const url = env?.SMS_API_URL?.trim();
  const apiKey = env?.SMS_API_KEY?.trim();
  if (!url || !apiKey) return null;
  return {
    url,
    apiKey,
    authHeader: env?.SMS_API_AUTH_HEADER?.trim() || 'Authorization',
    authScheme: env?.SMS_API_AUTH_SCHEME === '' ? '' : (env?.SMS_API_AUTH_SCHEME?.trim() || 'Bearer'),
    messageTemplate: env?.SMS_API_MESSAGE_TEMPLATE?.trim() || DEFAULT_MESSAGE_TEMPLATE,
  };
}

export interface SmsHttpRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** Substitute {phone}/{code} placeholders and build the outbound request. */
export function renderSmsRequest(config: SmsProviderConfig, phone: string, code: string): SmsHttpRequest {
  const url = config.url.replaceAll('{phone}', encodeURIComponent(phone)).replaceAll('{code}', encodeURIComponent(code));
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  headers[config.authHeader] = config.authScheme ? `${config.authScheme} ${config.apiKey}` : config.apiKey;
  const message = config.messageTemplate.replaceAll('{code}', code);
  const body = JSON.stringify({ phone, code, message });
  return { url, headers, body };
}

/**
 * POST the OTP to the gateway. Resolves true only on an HTTP 2xx within the
 * timeout; every other outcome (non-2xx, network error, timeout, missing
 * config) fails closed so the caller can invalidate the undelivered code.
 */
export async function deliverPhoneOtpSms(
  config: SmsProviderConfig | null,
  phone: string,
  code: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<boolean> {
  if (!config) return false;
  const request = renderSmsRequest(config, phone, code);
  try {
    const res = await fetchImpl(request.url, {
      method: 'POST',
      headers: request.headers,
      body: request.body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}
