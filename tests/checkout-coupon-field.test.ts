import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const src = readFileSync('src/islands/GuestCheckout.tsx', 'utf8');

describe('checkout coupon payload', () => {
  it('sends coupon_code (the field parseCheckoutCart reads), not couponCode', () => {
    expect(src).toContain('coupon_code: couponCode || undefined');
    expect(src).not.toContain('couponCode: couponCode || undefined');
  });
});
