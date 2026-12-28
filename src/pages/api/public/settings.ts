import type { APIContext } from 'astro';
import { getEnv } from '../../../lib/env';
import { PUBLIC_SETTINGS_DEFAULTS } from '../../../lib/public-settings';

const PUBLIC_KEYS = [
  'store.name',
  'store.tagline',
  'store.phone',
  'store.email',
  'store.address',
  'store.social_facebook',
  'store.social_instagram',
  'store.social_whatsapp',
  'announcement_message',
  'announcement_url',
  'delivery_inside_dhaka_paisa',
  'delivery_outside_dhaka_paisa',
] as const;

export async function GET(context: APIContext): Promise<Response> {
  const env = getEnv(context);
  const settings: Record<string, string> = { ...PUBLIC_SETTINGS_DEFAULTS };

  try {
    const placeholders = PUBLIC_KEYS.map(() => '?').join(',');
    const rows = await env.DB.prepare(
      `SELECT key, value FROM site_settings WHERE key IN (${placeholders})`
    ).bind(...PUBLIC_KEYS).all<{ key: string; value: string }>();

    if (rows.results) {
      for (const row of rows.results) {
        if (row.value) settings[row.key] = row.value;
      }
    }
  } catch {
    // Fallback to defaults on DB error
  }

  return Response.json({ ok: true, settings });
}
