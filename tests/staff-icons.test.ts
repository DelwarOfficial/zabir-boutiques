/**
 * Staff icon registry integrity: every semantic name resolves to real
 * Lucide path data (valid tags, string attrs, no leaked React `key`s).
 * Menu-icon coverage lives in tests/staff-menu-icons.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { STAFF_ICONS, hasStaffIcon, type StaffIconName } from '../src/lib/staff-icons';

const VALID_TAGS = new Set(['path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse']);

describe('staff icon registry', () => {
  it('every icon has at least one well-formed node', () => {
    const names = Object.keys(STAFF_ICONS) as StaffIconName[];
    expect(names.length).toBeGreaterThanOrEqual(50);
    for (const name of names) {
      const nodes = STAFF_ICONS[name];
      expect(nodes.length, name).toBeGreaterThan(0);
      for (const [tag, attrs] of nodes) {
        expect(VALID_TAGS.has(tag), `${name}:${tag}`).toBe(true);
        expect(attrs.key, `${name} leaked key attr`).toBeUndefined();
        for (const [k, v] of Object.entries(attrs)) {
          expect(typeof v, `${name}.${k}`).toBe('string');
          expect(v.length, `${name}.${k}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('hasStaffIcon guards semantic names only', () => {
    expect(hasStaffIcon('orders')).toBe(true);
    expect(hasStaffIcon('layout-dashboard')).toBe(false);
    expect(hasStaffIcon('nope')).toBe(false);
  });
});
