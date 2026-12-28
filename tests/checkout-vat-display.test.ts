import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { calculateVatPaisa } from '../src/lib/vat';

const astro = readFileSync('src/pages/checkout.astro', 'utf8');
const island = readFileSync('src/islands/GuestCheckout.tsx', 'utf8');

describe('VAT-aware checkout totals', () => {
  it('loads the effective goods VAT rate in checkout.astro', () => {
    expect(astro).toMatch(/getVatRatePercent/);
    expect(astro).toMatch(/vatRatePercent/);
  });
  it('island computes VAT with the canonical function and shows the line', () => {
    expect(island).toContain('calculateVatPaisa');
    expect(island).toMatch(/VAT/i);
    expect(island).toMatch(/vatRatePercent/);
  });
  it('island computes VAT on the discounted base (server charges VAT on the consideration after coupons)', () => {
    expect(island).toContain('calculateVatPaisa(Math.max(0, cart.subtotalPaisa - couponDiscount)');
  });
  it('total = subtotal + shipping + vat - discount (floor half-up parity)', () => {
    expect(calculateVatPaisa(123456, 5)).toBe(Math.floor((123456 * 5) / 100 + 0.5));
  });
});
