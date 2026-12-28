/**
 * POST /api/me/checkout-profile (C3) — express checkout autofill.
 * Requires a phone-OTP verification token (Authorization: Bearer, same
 * primitive as /api/me/data) and returns the latest delivery profile for
 * that phone: name, email, most recent non-empty address. No marketing
 * data, no order contents.
 */
import type { APIContext } from 'astro';
import { getEnv } from '../../../lib/env';
import { extractBearerToken, verifyPhoneToken } from '../../../lib/phone-verification';
import { normalizeBangladeshPhone } from '../../../lib/phone';

export async function POST(context: APIContext): Promise<Response> {
  const env = getEnv(context);
  let body: { phone?: string };
  try {
    body = await context.request.json();
  } catch {
    return Response.json({ ok: false, code: 'INVALID_JSON' }, { status: 400 });
  }

  const phone = normalizeBangladeshPhone(typeof body.phone === 'string' ? body.phone : '');
  if (!phone.ok) return Response.json({ ok: false, code: 'INVALID_PHONE' }, { status: 400 });

  const token = extractBearerToken(context.request);
  const verified = await verifyPhoneToken(token ?? '', env.SESSION_SECRET);
  if (!verified.valid) {
    return Response.json({ ok: false, code: 'PHONE_VERIFICATION_REQUIRED' }, { status: 401 });
  }
  if (verified.phone !== phone.phone && verified.phone !== phone.local) {
    return Response.json({ ok: false, code: 'PHONE_TOKEN_MISMATCH' }, { status: 403 });
  }

  try {
    const row = await env.DB.prepare(
      `SELECT name, email, address, shipping_zone FROM orders
       WHERE phone IN (?1, ?2) AND address IS NOT NULL AND address != ''
       ORDER BY created_at DESC LIMIT 1`
    ).bind(phone.phone, phone.local).first<{ name: string; email: string | null; address: string; shipping_zone: string | null }>();

    if (!row) return Response.json({ ok: true, found: false });

    return Response.json({
      ok: true,
      found: true,
      profile: {
        name: row.name,
        email: row.email ?? '',
        address: row.address,
        shippingZone: row.shipping_zone === 'outside_dhaka' ? 'outside_dhaka' : 'inside_dhaka',
      },
    });
  } catch {
    return Response.json({ ok: false, code: 'PROFILE_LOOKUP_FAILED' }, { status: 500 });
  }
}
