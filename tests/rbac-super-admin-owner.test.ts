/**
 * Super Admin is the primary owner: every permission the owner role has,
 * super_admin has too (plus the platform-control tier). Owner itself is
 * unchanged — business access only, no platform permissions.
 *
 * Regression: /api/payments/reconcile gated on `role !== 'owner' &&
 * role !== 'manager'`, which 403'd super_admin outright — the one place
 * a hand-rolled role list missed the primary owner.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { can, permissionsFor, isOwnerTier, isSuperAdmin } from '../src/lib/rbac';

describe('super_admin is the primary owner (superset of owner)', () => {
  it('can() grants super_admin every permission owner has', () => {
    const ownerPerms = permissionsFor('owner');
    expect(ownerPerms.length).toBeGreaterThan(0);
    for (const perm of ownerPerms) {
      expect(can('super_admin', perm), perm).toBe(true);
    }
  });

  it('permissionsFor(super_admin) is a superset of owner and covers the full union', () => {
    const superPerms = new Set(permissionsFor('super_admin'));
    for (const perm of permissionsFor('owner')) {
      expect(superPerms.has(perm), perm).toBe(true);
    }
    for (const perm of [
      'owner.full_access', 'roles.manage', 'system.api_code.manage',
      'backups.read', 'backups.download', 'backups.restore',
      'platform.full_access', 'api_keys.create', 'settings.platform.update',
    ] as const) {
      expect(superPerms.has(perm), perm).toBe(true);
    }
  });

  it('owner is unchanged: business access, no platform control', () => {
    expect(can('owner', 'backups.restore')).toBe(false);
    expect(can('owner', 'api_keys.create')).toBe(false);
    expect(can('owner', 'platform.full_access')).toBe(false);
    expect(can('owner', 'settings.platform.update')).toBe(false);
    expect(isSuperAdmin('owner')).toBe(false);
    expect(isOwnerTier('super_admin')).toBe(true);
    expect(isOwnerTier('owner')).toBe(true);
  });

  it('payments reconcile admits the owner tier via isOwnerTier, not a hand-rolled role list', () => {
    const src = readFileSync(resolve('./src/pages/api/payments/reconcile.ts'), 'utf8');
    expect(src).toContain('isOwnerTier(user.role)');
    expect(src).not.toContain("user.role !== 'owner' && user.role !== 'manager'");
  });
});
