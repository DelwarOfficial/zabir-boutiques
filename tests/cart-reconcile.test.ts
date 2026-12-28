import { describe, expect, it } from 'vitest';
import { reconcileCartState, captureCartVersion } from '../src/lib/cart-reconcile';

describe('reconcileCartState', () => {
  it('flags server items whose title is Unknown as unknownOnServer', () => {
    const r = reconcileCartState([{ variantId: 'a', quantity: 1 }], [{ variantId: 'ghost', quantity: 2, title: 'Unknown' }]);
    expect(r.unknownOnServer).toEqual(['ghost']);
    expect(r.missingOnServer).toEqual([]);
  });
  it('keeps server items with real titles even when absent locally (cross-device)', () => {
    const r = reconcileCartState([{ variantId: 'a', quantity: 1 }], [{ variantId: 'a', quantity: 1, title: 'Kurti' }, { variantId: 'b', quantity: 1, title: 'Other' }]);
    expect(r.unknownOnServer).toEqual([]);
  });
  it('never seeds when the server cart already has items (no destructive replace)', () => {
    const r = reconcileCartState([{ variantId: 'local-1', quantity: 2 }], [{ variantId: 'srv-1', quantity: 1, title: 'Kurti' }]);
    expect(r.unknownOnServer).toEqual([]);
    expect(r.missingOnServer).toEqual([]);
  });
  it('seeds every local item when the server cart is empty', () => {
    const r = reconcileCartState([{ variantId: 'a', quantity: 2 }, { variantId: 'b', quantity: 1 }], []);
    expect(r.missingOnServer).toEqual([{ variantId: 'a', quantity: 2 }, { variantId: 'b', quantity: 1 }]);
  });
  it('captureCartVersion accepts only finite non-negative numbers', () => {
    expect(captureCartVersion({ currentVersion: 7 })).toBe(7);
    expect(captureCartVersion({})).toBeNull();
    expect(captureCartVersion({ currentVersion: -3 })).toBeNull();
  });
});
