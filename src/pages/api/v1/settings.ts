/**
 * GET /api/v1/settings  [settings:read]  — store + commerce settings
 *
 * Read-only key/value view of site_settings (delivery charges, COD
 * limits, contact details, social links). Contains no credentials —
 * secrets live in Worker secrets, never in this table.
 */
import type { APIContext } from 'astro';
import { requireV1Scope } from '../../../lib/v1-auth';

export async function GET(context: APIContext): Promise<Response> {
  const auth = await requireV1Scope(context, 'settings:read', 'v1.settings.read');
  if ('error' in auth) return auth.error;

  const rows = await auth.auth.env.DB.prepare(
    `SELECT key, value, type, label, group_name, updated_at
     FROM site_settings ORDER BY group_name ASC, sort_order ASC`
  ).all<{ key: string; value: string; type: string; label: string | null; group_name: string | null; updated_at: string }>();

  const settings = (rows.results ?? []).map((r) => ({
    key: r.key,
    value: r.value,
    type: r.type,
    label: r.label,
    group: r.group_name,
    updatedAt: r.updated_at,
  }));

  return Response.json({ ok: true, settings });
}
