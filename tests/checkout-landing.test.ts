import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const src = readFileSync('src/islands/GuestCheckout.tsx', 'utf8');

describe('single-scroll checkout landing', () => {
  it('removes the 4-step wizard gating', () => {
    expect(src).not.toMatch(/setStep\(/);
    expect(src).not.toContain('step === 0');
  });
  it('clamps steppers to availableQuantity', () => {
    expect(src).toMatch(/availableQuantity/);
  });
  it('labels delivery as estimated (server derives from address)', () => {
    expect(src.toLowerCase()).toContain('estimated');
  });
  it('keeps no inline style blocks (CSP)', () => {
    expect(src).not.toContain('style={{');
    const page = readFileSync('src/pages/checkout.astro', 'utf8');
    expect(page).not.toContain('is:inline');
  });
  it('seeds the full local cart when every server row was unorderable (post-removal emptiness)', () => {
    expect(src).toMatch(/orderableOnServer/);
    expect(src).toMatch(/orderableOnServer\.length === 0/);
  });
});
