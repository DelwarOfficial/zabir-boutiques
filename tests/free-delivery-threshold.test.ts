import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { calculateDeliveryPaisa } from '../src/lib/checkout-pricing';

function fakeDb(settings: Record<string, string>): D1Database {
  let lastKey = '';
  return {
    prepare(_q: string) {
      return {
        bind(k: string) {
          lastKey = k;
          return {
            first: async () => (lastKey in settings ? { value: settings[lastKey] } : null),
          };
        },
        first: async () => null,
      };
    },
  } as unknown as D1Database;
}

describe('free-delivery threshold (L5, server-authoritative)', () => {
  const base = { delivery_inside_dhaka_paisa: '7000', delivery_outside_dhaka_paisa: '13000' };

  it('charges the normal rate when the threshold is disabled (0)', async () => {
    const rate = await calculateDeliveryPaisa(fakeDb({ ...base, 'commerce.free_delivery_threshold_paisa': '0' }), 'inside_dhaka', 600000);
    expect(rate).toBe(7000);
  });

  it('returns 0 delivery when subtotal meets the threshold', async () => {
    const rate = await calculateDeliveryPaisa(fakeDb({ ...base, 'commerce.free_delivery_threshold_paisa': '500000' }), 'inside_dhaka', 500000);
    expect(rate).toBe(0);
  });

  it('charges the normal rate below the threshold', async () => {
    const rate = await calculateDeliveryPaisa(fakeDb({ ...base, 'commerce.free_delivery_threshold_paisa': '500000' }), 'inside_dhaka', 499999);
    expect(rate).toBe(7000);
  });

  it('applies outside-Dhaka zone semantics with the threshold', async () => {
    const rate = await calculateDeliveryPaisa(fakeDb({ ...base, 'commerce.free_delivery_threshold_paisa': '500000' }), 'outside_dhaka', 900000);
    expect(rate).toBe(0);
  });

  it('cart.astro passes the threshold to CartContent', () => {
    const page = readFileSync('src/pages/cart.astro', 'utf8');
    expect(page).toMatch(/free_delivery_threshold_paisa/);
    expect(page).toMatch(/freeDeliveryThresholdPaisa/);
  });

  it('checkout honors the threshold too (display parity with server)', () => {
    const astro = readFileSync('src/pages/checkout.astro', 'utf8');
    expect(astro).toMatch(/freeDeliveryThresholdPaisa/);
    const island = readFileSync('src/islands/GuestCheckout.tsx', 'utf8');
    expect(island).toMatch(/freeDeliveryThreshold/);
    expect(island).toMatch(/cart\.subtotalPaisa >= freeDeliveryThreshold/);
  });
});

describe('express checkout (C3, Task 9)', () => {
  const endpoint = readFileSync('src/pages/api/me/checkout-profile.ts', 'utf8');
  const island = readFileSync('src/islands/GuestCheckout.tsx', 'utf8');

  it('profile endpoint: OTP-token protected, phone-bound, no order contents leaked', () => {
    expect(endpoint).toContain('verifyPhoneToken');
    expect(endpoint).toContain('PHONE_TOKEN_MISMATCH');
    expect(endpoint).not.toContain('SELECT * FROM orders WHERE phone IN (?1, ?2) ORDER BY created_at DESC LIMIT 100');
    expect(endpoint).toMatch(/address IS NOT NULL AND address != ''/);
  });

  it('rate-limited in middleware', () => {
    const mw = readFileSync('src/middleware.ts', 'utf8');
    expect(mw).toContain(String.raw`me\/checkout-profile`);
  });

  it('checkout offers OTP autofill that reuses the verification primitives', () => {
    expect(island).toContain('Returning customer?');
    expect(island).toContain('/api/me/verify-phone/send');
    expect(island).toContain('/api/me/verify-phone/confirm');
    expect(island).toContain('/api/me/checkout-profile');
  });
});
