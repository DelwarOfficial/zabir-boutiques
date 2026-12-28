import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

describe('product reviews foundation (C2, Task 5)', () => {
  const route = readFileSync('src/pages/api/products/[slug]/reviews.ts', 'utf8');

  it('migration exists with rollback and order-verified unique constraint', () => {
    expect(existsSync('db/migrations/0072_product_reviews.sql')).toBe(true);
    expect(existsSync('db/migrations/rollback/0072_rollback_product_reviews.sql')).toBe(true);
    const migration = readFileSync('db/migrations/0072_product_reviews.sql', 'utf8');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS product_reviews');
    expect(migration).toMatch(/UNIQUE INDEX.*order_id, product_id/);
  });

  it('POST verifies a delivered order that contains the product', () => {
    expect(route).toMatch(/status = 'delivered'/);
    expect(route).toMatch(/pv\.product_id = \?2/);
    expect(route).toContain("'pending'");
    expect(route).toMatch(/UNIQUE/);
  });

  it('GET exposes only approved reviews', () => {
    expect(route).toMatch(/status = 'approved'/);
  });

  it('is rate-limited in middleware', () => {
    const mw = readFileSync('src/middleware.ts', 'utf8');
    expect(mw).toContain(String.raw`/api\/products\/[^/]+\/reviews`);
  });

  it('PDP renders a client-side reviews section on the prerendered page', () => {
    const pdp = readFileSync('src/pages/products/[slug].astro', 'utf8');
    expect(pdp).toContain('id="product-reviews"');
    expect(pdp).toContain('/reviews');
    expect(pdp).toContain('cspNonce');
  });
});

describe('review moderation + homepage proof (C2, Task 6)', () => {
  it('staff moderation page + endpoints with products.manage RBAC', () => {
    expect(existsSync('src/pages/staff/reviews.astro')).toBe(true);
    const action = readFileSync('src/pages/api/staff/reviews/[id]/[action].ts', 'utf8');
    expect(action).toContain('products.manage');
    expect(action).toMatch(/approve|hidden/);
    const rbac = readFileSync('src/lib/staff-route-rbac.ts', 'utf8');
    expect(rbac).toMatch(/\/reviews.*products\.manage|includes\('\/reviews'\)/);
  });

  it('moderation is reachable from the staff menu (owner/manager)', () => {
    const menu = readFileSync('src/lib/staff-menu.ts', 'utf8');
    expect(menu).toContain("href: '/staff/reviews'");
  });

  it('homepage carries only the review promise the system can keep', () => {
    const home = readFileSync('src/pages/index.astro', 'utf8');
    // Reviews need a delivered order, so this statement is true by construction.
    expect(home).toContain('Only customers whose orders have been delivered can write a review');
    // The owner confirmed the follower count on 2026-12-28, so it is shown again.
    expect(home).toContain('695K+');
  });
});
