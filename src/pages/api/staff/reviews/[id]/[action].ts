/**
 * POST /api/staff/reviews/[id]/approve | hide — moderation actions (C2).
 * products.manage RBAC enforced here; staff mutations also pass CSRF middleware.
 */
import type { APIContext } from 'astro';
import { getEnv } from '../../../../../lib/env';
import { getCurrentStaffUser, can } from '../../../../../lib/rbac';
import { nowSql } from '../../../../../lib/dates';
import { safeLog } from '../../../../../lib/pii-scrubber';

async function moderate(context: APIContext, nextStatus: 'approved' | 'hidden'): Promise<Response> {
  const user = await getCurrentStaffUser(context);
  if (!user) return Response.json({ ok: false, error: 'Authentication required' }, { status: 401 });
  if (!can(user.role, 'products.manage')) return Response.json({ ok: false, error: 'Forbidden' }, { status: 403 });

  const env = getEnv(context);
  const id = context.params.id;
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) {
    return Response.json({ ok: false, error: 'Invalid review id' }, { status: 400 });
  }
  const result = await env.DB.prepare(
    `UPDATE product_reviews SET status = ?1 WHERE id = ?2`
  ).bind(nextStatus, id).run();
  if (!result.success) return Response.json({ ok: false, error: 'Update failed' }, { status: 500 });

  safeLog.info('[reviews] moderated', { reviewId: id, status: nextStatus, staff: user.email ?? user.role });
  return Response.json({ ok: true, status: nextStatus });
}

export async function POST(context: APIContext): Promise<Response> {
  const action = context.params.action;
  if (action === 'approve') return moderate(context, 'approved');
  if (action === 'hide') return moderate(context, 'hidden');
  return Response.json({ ok: false, error: 'Unknown action' }, { status: 404 });
}
