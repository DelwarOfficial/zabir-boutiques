/**
 * Staff menu presentation layer: every item carries an icon that exists in
 * the registry and belongs to a defined group; role filtering is unchanged
 * (same visible sets as before the grouped/icon redesign).
 */
import { describe, expect, it } from 'vitest';
import { groupedMenuForRole, menuForRole, MENU_GROUPS } from '../src/lib/staff-menu';
import { hasStaffIcon } from '../src/lib/staff-icons';

const ROLES = ['super_admin', 'owner', 'manager', 'staff', 'viewer'] as const;

describe('staff menu icons + groups', () => {
  it('every menu item across all roles has a registry icon and a defined group', () => {
    const seen = new Set<string>();
    for (const role of ROLES) {
      for (const item of menuForRole(role)) {
        expect(hasStaffIcon(item.icon), `${item.href}:${item.icon}`).toBe(true);
        expect(MENU_GROUPS.some((g) => g.id === item.group), `${item.href}:${item.group}`).toBe(true);
        seen.add(item.href);
      }
    }
    expect(seen.size).toBe(34);
  });

  it('groups are non-empty, ordered, and preserve role filtering', () => {
    for (const role of ROLES) {
      const groups = groupedMenuForRole(role);
      const flat = groups.flatMap((g) => g.items.map((i) => i.href));
      expect(flat).toEqual(menuForRole(role).map((i) => i.href));
      const order = groups.map((g) => MENU_GROUPS.findIndex((mg) => mg.id === g.id));
      expect(order).toEqual([...order].sort((a, b) => a - b));
    }
  });

  it('viewer sees no Sell/Fulfil groups; staff sees Packing in Fulfil', () => {
    const viewerGroups = groupedMenuForRole('viewer').map((g) => g.id);
    expect(viewerGroups).toEqual(['overview', 'manage']);
    const staffGroups = groupedMenuForRole('staff');
    const fulfil = staffGroups.find((g) => g.id === 'fulfil');
    expect(fulfil?.items.map((i) => i.label)).toContain('Packing Queue');
  });

  it('only the four measurable items carry badge keys (escalations has no data source)', () => {
    const badged = new Set<string>();
    for (const role of ROLES) {
      for (const item of menuForRole(role)) {
        if (item.badge) badged.add(item.badge);
      }
    }
    expect([...badged].sort()).toEqual(['fraudFlagged', 'lowStock', 'packingQueue', 'pendingReview']);
  });
});
