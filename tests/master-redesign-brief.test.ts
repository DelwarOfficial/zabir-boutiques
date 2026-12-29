import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { storefrontPhotos } from '../src/data/storefront-photos';

const read = (path: string) => readFileSync(path, 'utf8');

describe('master redesign brief: tokens, type and geometry', () => {
  it('uses the black/gold/ivory palette in both themes', () => {
    const global = read('src/styles/global.css');
    const tokens = read('src/styles/tokens.css');
    for (const value of ['#FAF8F3', '#F0ECE4', '#765019', '#D4AF37', '#E9D49A', '#050505', '#141414', '#202020']) {
      expect(global + tokens, value).toContain(value);
    }
    expect(global).toContain('--primary: #D4AF37');
    expect(global).toContain('--primary-text: #050505');
    expect(global).toContain('--primary-hover: #E9D49A');
    expect(global).toContain('--bg: #FAF8F3');
    expect(global).toContain('--bg: #050505');
  });

  it('loads Playfair Display and Manrope from self-hosted variable fonts', () => {
    const global = read('src/styles/global.css');
    const root = read('src/layouts/RootLayout.astro');
    expect(global).toContain('font-family: "Playfair Display"');
    expect(global).toContain('font-family: "Manrope"');
    expect(global).toContain('"Noto Sans Bengali"');
    expect(existsSync('public/fonts/playfair-display-variable.woff2')).toBe(true);
    expect(existsSync('public/fonts/manrope-variable.woff2')).toBe(true);
    expect(root).toContain('/fonts/playfair-display-variable.woff2');
    expect(root).toContain('/fonts/manrope-variable.woff2');
    expect(root).not.toContain('fonts.googleapis.com');
  });

  it('uses the 1280px container with 20/32/48px gutters and black footer', () => {
    for (const file of [
      'src/layouts/RootLayout.astro',
      'src/components/shell/Header.astro',
      'src/components/shell/CategoryRail.astro',
      'src/components/shell/Footer.astro',
    ]) {
      const source = read(file);
      expect(source, file).toContain('max-w-7xl');
      expect(source, file).toContain('px-5');
      expect(source, file).toContain('md:px-8');
      expect(source, file).toContain('lg:px-12');
      expect(source, file).not.toContain('lg:px-16');
    }
    expect(read('src/components/shell/Footer.astro')).toContain('bg-[#050505]');
    expect(read('src/components/shell/Footer.astro')).toContain('[--ink:#ffffff]');
    expect(read('src/components/shell/Footer.astro')).toContain('text-[var(--ink)]');
    expect(read('src/layouts/RootLayout.astro')).toContain('content="#FAF8F3"');
    expect(read('src/layouts/RootLayout.astro')).toContain('content="#050505"');
  });

  it('removes duplicate desktop category navigation while keeping the category rail', () => {
    const header = read('src/components/shell/Header.astro');
    expect(header).not.toContain('Category nav (desktop)');
    expect(header).not.toContain('>Pakistani</a>');
    expect(read('src/components/shell/CategoryRail.astro')).toContain('aria-label="Product categories"');
  });

  it('crops the original artwork to a legible monogram for the header lockup', () => {
    const logo = read('src/components/BrandLogo.astro');
    expect(logo).toContain('viewBox="266 162 453 302"');
    expect(logo).not.toContain('viewBox="266 162 453 617"');
    expect(read('src/components/shell/Header.astro')).toContain('BrandLogo class="hidden h-10 w-auto shrink-0 sm:block"');
    // Light theme: the whole monogram, ornament included, is black. Dark keeps gold.
    // The style must be global: a scoped [data-theme] ancestor never matches <html>.
    expect(logo).toContain('<style is:global>');
    expect(logo).toContain('.zb-accent { fill: var(--zb-accent, var(--ink)); }');
    expect(logo).toContain('[data-theme="dark"] .zb-accent { fill: var(--zb-accent, var(--brand-storefront)); }');
    expect(read('src/components/shell/Footer.astro')).toContain('[--zb-accent:#E9D49A]');
  });

  it('uses an optimized dark social logo instead of the deleted glowing JPG', () => {
    expect(existsSync('public/assets/logo-dark.jpg')).toBe(true);
    for (const file of ['src/pages/index.astro', 'src/pages/products/[slug].astro', 'src/pwa/sw.template.js']) {
      expect(read(file), file).not.toContain('/assets/zabir-logo.jpg');
      expect(read(file), file).toContain('/assets/logo-dark.jpg');
    }
  });

  it('replaces storefront pill controls and product actions with the 8px gold system', () => {
    const storefrontFiles = [
      'src/components/shell/Header.astro',
      'src/components/product/ProductCard.astro',
      'src/islands/AddToCartButton.tsx',
      'src/islands/GuestCheckout.tsx',
      'src/islands/CartContent.tsx',
      'src/islands/CartDrawer.tsx',
      'src/islands/Search.tsx',
      'src/islands/OrderTrack.tsx',
    ];
    for (const file of storefrontFiles) {
      expect(read(file), file).not.toContain('rounded-full');
    }
    expect(read('src/components/product/ProductCard.astro')).toContain('rounded-lg');
    expect(read('src/components/product/ProductCard.astro')).toContain('bg-[var(--primary)]');
    expect(read('src/islands/AddToCartButton.tsx')).toContain('bg-[var(--primary)]');
    expect(read('src/islands/AddToCartButton.tsx')).toContain('rounded-lg');
    expect(read('src/islands/GuestCheckout.tsx')).toContain('bg-[var(--primary)]');
  });
});

describe('master redesign brief: homepage composition', () => {
  const home = read('src/pages/index.astro');
  const heroIndex = home.indexOf('Elegance in Every Detail.');
  const trustIndex = home.indexOf('Nationwide delivery');
  const collectionsIndex = home.indexOf('Shop by Category');
  const featuredIndex = home.indexOf('Featured products');

  it('opens with the signature headline, both real calls to action, and the dress-form photo', () => {
    expect(home).toContain('Elegance in Every Detail.');
    expect(home).toContain('Discover Pakistani, Indian and ZB Stitch collections. Shop online or visit our Wari showroom.');
    expect(home).toContain('Explore Collection');
    expect(home).toContain('Visit Showroom');
    expect(home).toContain('/assets/demo/fb-556413466668769.jpg');
    const heroFbid = home.match(/\/assets\/demo\/fb-(\d+)\.jpg/)?.[1];
    expect(heroFbid).toBeTruthy();
    expect(storefrontPhotos.map((photo) => photo.fbid)).not.toContain(heroFbid);
    expect(home).not.toContain('/assets/hero/fb-1501311758845597.jpg');
    expect(home).not.toContain('Zabir<br />Boutiques');
    expect(home).toContain('md:grid-cols-[minmax(0,46fr)_minmax(0,54fr)]');
    expect(home).toContain('md:h-[500px]');
  });

  it('places trust information immediately after the hero and before collections', () => {
    expect(heroIndex).toBeGreaterThan(-1);
    expect(trustIndex).toBeGreaterThan(heroIndex);
    expect(collectionsIndex).toBeGreaterThan(trustIndex);
    expect(featuredIndex).toBeGreaterThan(collectionsIndex);
    expect(home).toContain('Cash on delivery');
    expect(home).toContain('Customer support');
    expect(home).toContain('<DeliveryNotes');
  });

  it('requests eight actual featured products for the two desktop rows', () => {
    expect(home).toContain('CATALOG_PRODUCTS.slice(0, 8)');
  });
});
