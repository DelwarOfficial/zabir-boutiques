/**
 * Public store settings, read from D1 in one query.
 *
 * The storefront API and server-rendered pages (the cart and the order page)
 * both start from the shared defaults and take whatever the owner has set, so
 * a phone number, a WhatsApp link or a delivery charge never differs between
 * them. `deliveryPaisa` is the one reader for the charge, on the server and in
 * the browser.
 */
import { PUBLIC_SETTINGS_DEFAULTS, deliveryPaisa, type PublicSettings } from '../public-settings';

export { deliveryPaisa, type PublicSettings };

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
