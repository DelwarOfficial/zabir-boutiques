import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { CATALOG_PRODUCTS } from '../src/data/catalog';
import { DEMO_PRODUCTS } from '../src/data/demo-products';
import {
  DEMO_CATALOG_ENABLED,
  FACEBOOK_ALBUM_PRODUCTS,
  FACEBOOK_DEMO_PRODUCTS,
  FACEBOOK_PHOTO_PROVENANCE,
} from '../src/data/facebook-demo-products';

describe('Facebook demo catalog data', () => {
  it('has exactly 12 products with unique ids, slugs and fbids', () => {
    expect(FACEBOOK_DEMO_PRODUCTS).toHaveLength(12);
    expect(new Set(FACEBOOK_DEMO_PRODUCTS.map((p) => p.id)).size).toBe(12);
    expect(new Set(FACEBOOK_DEMO_PRODUCTS.map((p) => p.slug)).size).toBe(12);
    expect(new Set(FACEBOOK_DEMO_PRODUCTS.map((p) => p.fbid)).size).toBe(12);
  });

  it('keeps demo titles honest — no fabric, origin or availability claims', () => {
    for (const product of FACEBOOK_DEMO_PRODUCTS) {
      expect(product.title.toLowerCase()).toContain('demo');
      expect(product.title).toMatch(/Facebook Look \d\d/);
    }
  });

  it('points every image at a checked-in /assets/demo photo that exists', () => {
    for (const product of FACEBOOK_DEMO_PRODUCTS) {
      expect(product.imageUrl).toMatch(/^\/assets\/demo\/fb-\d+\.jpg$/);
      expect(existsSync(`public${product.imageUrl}`), `missing ${product.imageUrl}`).toBe(true);
    }
  });

  it('records the Facebook source URL for every photo (12 looks + 24 album fills)', () => {
    expect(FACEBOOK_PHOTO_PROVENANCE).toHaveLength(36);
    for (const product of [...FACEBOOK_DEMO_PRODUCTS, ...FACEBOOK_ALBUM_PRODUCTS]) {
      const entry = FACEBOOK_PHOTO_PROVENANCE.find((p) => p.fbid === product.fbid);
      expect(entry, `no provenance for ${product.fbid}`).toBeDefined();
      expect(entry!.sourceUrl).toContain(`fbid=${product.fbid}`);
      expect(new URL(entry!.sourceUrl).hostname).toBe('www.facebook.com');
    }
  });

  it('does not collide with the real catalog or seeded products', () => {
    const realSlugs = new Set([...CATALOG_PRODUCTS, ...DEMO_PRODUCTS].map((p) => p.slug));
    const realIds = new Set([...CATALOG_PRODUCTS, ...DEMO_PRODUCTS].map((p) => p.id));
    for (const product of FACEBOOK_DEMO_PRODUCTS) {
      expect(realSlugs.has(product.slug)).toBe(false);
      expect(realIds.has(product.id)).toBe(false);
    }
  });

  it('never leaks demo products into the production snapshot or DB seeds', () => {
    // products-snapshot.json is build-generated (build-static-snapshots);
    // when present it must never contain a demo slug.
    if (existsSync('src/data/products-snapshot.json')) {
      const snapshot = readFileSync('src/data/products-snapshot.json', 'utf8');
      for (const product of FACEBOOK_DEMO_PRODUCTS) {
        expect(snapshot).not.toContain(product.slug);
      }
    }
    const seed37 = readFileSync('db/migrations/0037_site_settings_seed.sql', 'utf8');
    const seed41 = readFileSync('db/migrations/0041_seed_site_settings_commerce_defaults.sql', 'utf8');
    for (const product of FACEBOOK_DEMO_PRODUCTS) {
      expect(seed37).not.toContain(product.slug);
      expect(seed41).not.toContain(product.slug);
    }
  });
});

describe('demo catalog surface', () => {
  it('is dev-only', () => {
    expect(DEMO_CATALOG_ENABLED).toBeTypeOf('boolean');
    expect(DEMO_CATALOG_ENABLED).toBe(true);
  });

  it('gates the demo pages behind the dev-only flag', () => {
    const index = readFileSync('src/pages/demo/index.astro', 'utf8');
    const detail = readFileSync('src/pages/demo/[slug].astro', 'utf8');
    expect(index).toContain('DEMO_CATALOG_ENABLED');
    expect(detail).toContain('DEMO_CATALOG_ENABLED');
  });

  it('renders no cart, buy-now or checkout affordances on demo pages', () => {
    const index = readFileSync('src/pages/demo/index.astro', 'utf8');
    const detail = readFileSync('src/pages/demo/[slug].astro', 'utf8');
    for (const markup of [index, detail]) {
      expect(markup).not.toContain('AddToCartButton');
      expect(markup).not.toContain('addItemToLocalCart');
      expect(markup).not.toContain('/buy-now/');
      expect(markup).not.toContain('/api/checkout');
    }
  });

  it('marks the homepage demo section as dev-only and demo-labelled', () => {
    const home = readFileSync('src/pages/index.astro', 'utf8');
    expect(home).toContain('DEMO_CATALOG_ENABLED');
    expect(home).toContain('Demo catalog');
  });
});

describe('Facebook album demo products (category fill)', () => {
  const ALBUM_CATEGORIES = ['pakistani-collection', 'indian-collection', 'zb-stitch', 'jewelry'];

  it('fills the four photo-backed categories with 6 products each', () => {
    expect(FACEBOOK_ALBUM_PRODUCTS).toHaveLength(24);
    for (const category of ALBUM_CATEGORIES) {
      const items = FACEBOOK_ALBUM_PRODUCTS.filter((p) => p.categorySlug === category);
      expect(items, category).toHaveLength(6);
    }
  });

  it('has unique ids, slugs, fbids and existing checked-in photos', () => {
    expect(new Set(FACEBOOK_ALBUM_PRODUCTS.map((p) => p.id)).size).toBe(24);
    expect(new Set(FACEBOOK_ALBUM_PRODUCTS.map((p) => p.slug)).size).toBe(24);
    expect(new Set(FACEBOOK_ALBUM_PRODUCTS.map((p) => p.fbid)).size).toBe(24);
    for (const product of FACEBOOK_ALBUM_PRODUCTS) {
      expect(product.imageUrl).toMatch(/^\/assets\/demo\/fb-\d+\.jpg$/);
      expect(existsSync(`public${product.imageUrl}`), `missing ${product.imageUrl}`).toBe(true);
    }
  });

  it('records album provenance — category comes from the page album, not a guess', () => {
    for (const product of FACEBOOK_ALBUM_PRODUCTS) {
      const entry = FACEBOOK_PHOTO_PROVENANCE.find((p) => p.fbid === product.fbid);
      expect(entry, `no provenance for ${product.fbid}`).toBeDefined();
      expect(entry!.albumName, `${product.fbid} missing albumName`).toBeTruthy();
      expect(entry!.sourceUrl).toContain(`fbid=${product.fbid}`);
      // No brand-level subcategory claims: subcategory falls back to parent.
      expect(product.subcategorySlug).toBe(product.categorySlug);
      expect(product.isDemo).toBe(true);
    }
  });

  it('fills category pages in dev via the catalog fallback — look pool stays off category pages', () => {
    // A production snapshot build writes src/data/products-snapshot.json
    // (gitignored); when present, the real catalog wins even in dev and
    // the demo fallback correctly stays out of the way.
    if (existsSync('src/data/products-snapshot.json')) return;
    const catalogById = new Map(CATALOG_PRODUCTS.map((p) => [p.id, p]));
    for (const product of FACEBOOK_ALBUM_PRODUCTS) {
      const inCatalog = catalogById.get(product.id);
      expect(inCatalog, `${product.id} not in dev catalog`).toBeDefined();
      expect(inCatalog!.isDemo).toBe(true);
    }
    for (const look of FACEBOOK_DEMO_PRODUCTS) {
      expect(catalogById.has(look.id), `${look.id} must stay off category pages`).toBe(false);
    }
  });

  it('marks demo cards and hides order affordances on demo surfaces', () => {
    const card = readFileSync('src/components/product/ProductCard.astro', 'utf8');
    const pdp = readFileSync('src/pages/products/[slug].astro', 'utf8');
    expect(card).toContain('isDemo');
    expect(pdp).toContain('isDemo');
    // Demo PDPs never emit Product JSON-LD (fake offers in search results).
    expect(pdp).toMatch(/isDemo[^>]*\?\s*\(?[^)]*productJsonLd|!isDemo && \(/s);
  });
});

describe('hero product image', () => {
  it('uses a checked-in dress-form Facebook photo as the homepage hero', () => {
    expect(existsSync('public/assets/demo/fb-556413466668769.jpg'), 'hero asset missing').toBe(true);
    expect(existsSync('public/assets/demo/fb-556413466668769-720.webp'), 'phone hero derivative missing').toBe(true);
    expect(existsSync('public/assets/demo/fb-556413466668769-1152.webp'), 'desktop hero derivative missing').toBe(true);
    const home = readFileSync('src/pages/index.astro', 'utf8');
    expect(home).toContain('/assets/demo/fb-556413466668769.jpg');
    expect(home).toContain('/assets/demo/fb-556413466668769-720.webp 720w');
    expect(home).toContain('rel="preload"');
    // The portrait photo is cropped to a 500px desktop editorial frame,
    // biased toward the top so the garment stays in frame.
    expect(home).toContain('md:h-[500px]');
    expect(home).toContain('object-[center_18%]');
    expect(home).not.toContain('/assets/hero/fb-1501311758845597.jpg');
    expect(home).not.toContain('/assets/zb-hero.svg');
  });
});
