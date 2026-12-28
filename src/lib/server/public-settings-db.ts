/**
 * Public store settings, read from D1 in one query.
 *
 * The storefront API and server-rendered pages (the order page) both start
 * from the shared defaults and take whatever the owner has set, so a phone
 * number, a WhatsApp link or a delivery charge never differs between them.
 */
import { PUBLIC_SETTINGS_DEFAULTS } from '../public-settings';

export type PublicSettings = Record<string, string>;

export const PUBLIC_SETTING_KEYS = Object.keys(PUBLIC_SETTINGS_DEFAULTS);

export async function loadPublicSettings(db: D1Database): Promise<PublicSettings> {
  const settings: PublicSettings = { ...PUBLIC_SETTINGS_DEFAULTS };
  try {
    const placeholders = PUBLIC_SETTING_KEYS.map(() => '?').join(',');
    const rows = await db
      .prepare(`SELECT key, value FROM site_settings WHERE key IN (${placeholders})`)
      .bind(...PUBLIC_SETTING_KEYS)
      .all<{ key: string; value: string }>();
    for (const row of rows.results ?? []) {
      // A blank row is not a setting; the default stands.
      if (row.value && row.key in PUBLIC_SETTINGS_DEFAULTS) settings[row.key] = row.value;
    }
  } catch {
    // Defaults on a database error.
  }
  return settings;
}

/**
 * A delivery charge as integer paisa for a zone, or `fallback` when the
 * setting is missing or not a non-negative whole number. This is what the
 * order form shows and what checkout will charge; it is never adjusted here.
 */
export function deliveryPaisa(settings: PublicSettings, zone: 'inside' | 'outside', fallback: number): number {
  const raw = settings[zone === 'inside' ? 'delivery_inside_dhaka_paisa' : 'delivery_outside_dhaka_paisa'];
  const paisa = Number(raw);
  return Number.isSafeInteger(paisa) && paisa >= 0 ? paisa : fallback;
}
