/**
 * POST /api/v1/inventory/adjust  [inventory:write]  — adjust variant stock
 *
 * Mirrors /api/staff/inventory/adjust (idempotency key required, reason
 * validation, VariantInventoryDO serialization, stock_adjustments audit
 * trail) with the API key as requester. The staff path's session step-up
 * is replaced by the API-key credential itself (scoped, revocable,
 * rate-limited). The two-person rule is unchanged: a stock DECREASE
 * still requires approvedByStaffId — a different, active staff member
 * with inventory.adjust permission.
 */
import type { APIContext } from 'astro';
import { requireV1Scope, v1AuditActor } from '../../../../lib/v1-auth';
import { can } from '../../../../lib/rbac';
import { doAdjustStock } from '../../../../lib/do-client';
import { prepareAuditLogInsert } from '../../../../lib/audit';
import { ADJUSTMENT_REASONS } from '../../../../types/inventory';

export async function POST(context: APIContext): Promise<Response> {
  const auth = await requireV1Scope(context, 'inventory:write', 'v1.inventory.adjust');
  if ('error' in auth) return auth.error;
  const { env, principal } = auth.auth;

  let body: { variantId?: string; delta?: number; reason?: string; notes?: string; approvedByStaffId?: string; idempotency_key?: string };

  try {
    body = await context.request.json();
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const { variantId, delta, reason, notes, approvedByStaffId } = body;

  // Idempotency: without a stable key every network retry double-applies
  // the delta. Required, same as the staff endpoint and /api/checkout.
  const idempotencyKey = context.request.headers.get('Idempotency-Key') ?? body.idempotency_key;
  if (!idempotencyKey || typeof idempotencyKey !== 'string') {
    return Response.json({ ok: false, error: 'MISSING_IDEMPOTENCY_KEY' }, { status: 400 });
  }

  if (!variantId || typeof variantId !== 'string') {
    return Response.json({ ok: false, error: 'variantId is required' }, { status: 400 });
  }
  if (!Number.isSafeInteger(delta) || delta === 0) {
    return Response.json({ ok: false, error: 'delta must be a non-zero integer' }, { status: 400 });
  }
  const stockDelta = delta as number;
  if (!reason || typeof reason !== 'string' || !ADJUSTMENT_REASONS.find(r => r.value === reason)) {
    return Response.json({ ok: false, error: 'reason must be a valid adjustment reason' }, { status: 400 });
  }
  if (notes && (typeof notes !== 'string' || notes.length > 1000)) {
    return Response.json({ ok: false, error: 'notes must be under 1000 characters' }, { status: 400 });
  }

  const reasonDef = ADJUSTMENT_REASONS.find(r => r.value === reason)!;
  if (stockDelta > 0 && !reasonDef.isPositive) {
    return Response.json({ ok: false, error: `Reason "${reasonDef.label}" does not allow stock increases` }, { status: 400 });
  }
  if (stockDelta < 0 && !reasonDef.isNegative) {
    return Response.json({ ok: false, error: `Reason "${reasonDef.label}" does not allow stock decreases` }, { status: 400 });
  }

  // Two-person rule: an API-keyed decrease must still be approved by an
  // active staff member with inventory.adjust permission. The requester
  // here is the API key, so the approver just has to be valid staff.
  if (stockDelta < 0) {
    if (!approvedByStaffId || typeof approvedByStaffId !== 'string') {
      return Response.json({ ok: false, error: 'APPROVER_REQUIRED' }, { status: 400 });
    }
    const approver = await env.DB
      .prepare('SELECT id, role, is_active FROM staff_users WHERE id = ?1')
      .bind(approvedByStaffId)
      .first<{ id: string; role: string; is_active: number }>();
    if (!approver || !approver.is_active || !can(approver.role as Parameters<typeof can>[0], 'inventory.adjust')) {
      return Response.json({ ok: false, error: 'INVALID_APPROVER' }, { status: 400 });
    }
  }

  const result = await doAdjustStock(env, variantId, stockDelta, reason, null, notes ?? undefined, idempotencyKey);
  if (!result.ok) {
    const status = result.error === 'INSUFFICIENT_STOCK' ? 409 : 500;
    return Response.json({ ok: false, error: result.error, currentStock: result.current_stock }, { status });
  }

  const auditStmt = await prepareAuditLogInsert(env.DB, {
    ...v1AuditActor(principal),
    action: 'inventory.adjust',
    entityType: 'stock_adjustment',
    entityId: result.adjustment_id,
    metadata: {
      ...v1AuditActor(principal).metadata,
      variantId,
      delta: stockDelta,
      previousStock: result.previous_stock,
      newStock: result.new_stock,
      reason,
      approvedByStaffId: approvedByStaffId ?? null,
    },
  });
  await env.DB.batch([auditStmt], { atomic: true });

  return Response.json({
    ok: true,
    adjustment_id: result.adjustment_id,
    previous_stock: result.previous_stock,
    new_stock: result.new_stock,
  });
}
