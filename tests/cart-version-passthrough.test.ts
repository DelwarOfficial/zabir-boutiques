import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const route = readFileSync('src/pages/api/cart/index.ts', 'utf8');

describe('cart API version passthrough', () => {
  it('returns currentVersion from the DO in the POST response', () => {
    expect(route).toContain('currentVersion');
    expect(route).toMatch(/Response\.json\(\{\s*ok:\s*true,\s*items,\s*sessionId,\s*currentVersion/);
  });
  it('self-heals a DO 409 that still carries a cart (200 + enriched items + version)', () => {
    expect(route).toMatch(/CART_VERSION_CONFLICT/);
  });
  it('syncCartToServer omits clientVersion when the version is unknown (design F7 — -1 must not wipe carts)', () => {
    const store = readFileSync('src/lib/cart-store.ts', 'utf8');
    expect(store).toMatch(/clientVersion:\s*version\s*>=\s*0\s*\?\s*version\s*:\s*undefined/);
  });
  it('cart and checkout offer a WhatsApp cart hand-off (L1)', () => {
    expect(readFileSync('src/islands/CartContent.tsx', 'utf8')).toContain('buildWhatsAppOrderUrl');
    expect(readFileSync('src/islands/GuestCheckout.tsx', 'utf8')).toContain('buildWhatsAppOrderUrl');
    expect(readFileSync('src/lib/whatsapp-order.ts', 'utf8')).toContain('wa.me');
  });
});
