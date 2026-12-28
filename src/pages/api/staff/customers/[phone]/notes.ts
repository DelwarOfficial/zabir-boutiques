/**
 * POST /api/staff/customers/[phone]/notes — internal CRM notes (C1).
 * orders.update RBAC (staff mutations also pass CSRF middleware).
 */
import type { APIContext } from 'astro';
import { getEnv } from '../../../../../lib/env';
import { getCurrentStaffUser, can } from '../../../../../lib/rbac';
import { nowSql } from '../../../../../lib/dates';

export async function POST(context: APIContext): Promise<Response> {
  const user = await getCurrentStaffUser(context);
  if (!user) return Response.json({ ok: false, error: 'Authentication required' }, { status: 401 });
  if (!can(user.role, 'orders.update')) return Response.json({ ok: false, error: 'Forbidden' }, { status: 403 });

  const phone = context.params.phone;
  if (typeof phone !== 'string' || !/^[0-9+\-]{8,15}$/.test(phone)) {
    return Response.json({ ok: false, error: 'Invalid phone' }, { status: 400 });
  }

  let body: { notes?: string };
  try {
    body = await context.request.json();
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }
  const notes = typeof body.notes === 'string' ? body.notes.slice(0, 2000) : '';

  const env = getEnv(context);
  const result = await env.DB.prepare(
    `UPDATE customers SET notes = ?1, updated_at = ?2 WHERE phone = ?3`
  ).bind(notes, nowSql(), phone).run();
  if (!result.success) return Response.json({ ok: false, error: 'Update failed' }, { status: 500 });

  return Response.json({ ok: true });
}
