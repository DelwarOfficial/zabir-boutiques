// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyVariant, bindProductView } from '../src/scripts/product-view';
import { stockLabel } from '../src/lib/stock-text';

const read = (path: string) => readFileSync(path, 'utf8');
const pdp = read('src/pages/products/[slug].astro');
const purchaseInfo = read('src/components/product/PurchaseInfo.astro');
const layout = read('src/layouts/RootLayout.astro');
const css = read('src/styles/global.css');

// The page scale: 13 / 16 / 20 / 30 and the title. Nothing smaller, nothing uppercase.
const OFF_SCALE = /uppercase|text-\[(?:[0-9]|1[0-2])px\]|\btext-xs\b|\btext-sm\b|\btext-2xl\b|\btext-4xl\b|\btext-5xl\b/;
// Parts are separated by space and tone, not by lines; buttons share one corner; no symbol icons.
const CHROME = /rounded-(?:xl|2xl|3xl)\b|shadow-(?:sm|md|lg|xl)\b|shadow-\[|border-t\b|★|☆/;

describe('product page: language and honesty', () => {
  const BANGLA = /[\u0980-\u09F2\u09F4-\u09FF\u0964]/;

  it('speaks plain English to the customer, not the team, and has no Bangla left', () => {
    for (const file of [pdp, purchaseInfo, read('src/islands/VariantSelector.tsx')]) {
      expect(file).not.toMatch(BANGLA);
      expect(file).not.toMatch(/Exact product photo unavailable|Chat on WhatsApp|Need Help\?|Shipping & Delivery|Premium fabric/);
    }
    expect(pdp).toContain('Add to cart');
    expect(pdp).toContain('Buy now');
  });

  it('never shows engineering copy', () => {
    expect(pdp).not.toMatch(/\bD1\b|UddoktaPay|conditionally|trusted during checkout|placeholders/);
    expect(purchaseInfo).not.toMatch(/\bD1\b|UddoktaPay/);
  });

  it('takes the delivery charge and the WhatsApp link from the store settings, never from the page', () => {
    expect(pdp).not.toMatch(/wa\.me\/\d|৳\s?\d/);
    expect(purchaseInfo).not.toMatch(/wa\.me\/\d|৳\s?\d/);
    expect(purchaseInfo).toContain('<DeliveryNotes');
    expect(purchaseInfo).not.toContain('deliveryNote(');
    const notes = read('src/components/primitives/DeliveryNotes.astro');
    expect(notes).toContain('data-delivery-note="inside"');
    expect(notes).toContain('data-delivery-note="outside"');
    expect(purchaseInfo).toContain('whatsappHref(');
    expect(purchaseInfo).toContain('data-store-whatsapp');
    expect(purchaseInfo).toContain('data-store-phone');
    // A server-rendered page hands over the live settings it has already read.
    expect(purchaseInfo).toContain('Astro.props.settings ?? defaults');
    expect(read('src/scripts/storefront-events.ts')).toContain('data-store-phone');
  });

  it('shows delivery, payment and help in the open instead of behind tabs', () => {
    expect(pdp).not.toContain('ProductDetails');
    expect(pdp).not.toContain('product-tabs');
    expect(purchaseInfo).not.toContain('role="tablist"');
    expect(purchaseInfo).toContain('Cash on delivery');
    expect(purchaseInfo).not.toContain('shell-card');
  });

  it('does not invent a description for a product that has none', () => {
    expect(pdp).not.toMatch(/Premium fabric|boutique craft/i);
  });

  it('keeps a space between a sentence and the link inside it (Astro drops a line break there)', () => {
    expect(purchaseInfo).toMatch(/product\{' '\}\s*<a[\s>]/);
    expect(pdp).toMatch(/from the\{' '\}\s*<a[\s>]/);
    // A flex container does not render the spaces between its own children.
    expect(pdp).toMatch(/<span lang="en">\{albumName\}<\/span> album/);
    expect(pdp).not.toMatch(/<a[^>]*inline-flex[^>]*><span lang="en">\{albumName\}/);
  });
});

describe('product page: layout and scale', () => {
  it('keeps to the page type scale and uses one corner style for its buttons', () => {
    for (const file of [pdp, purchaseInfo, read('src/islands/VariantSelector.tsx'), read('src/islands/ProductGallery.tsx')]) {
      expect(file).not.toMatch(OFF_SCALE);
      expect(file).not.toMatch(CHROME);
    }
    expect(pdp).not.toMatch(/<button[^>]*rounded-(?:xl|2xl|3xl)/s);
    expect(pdp).not.toMatch(/animate-pulse/);
  });

  it('lets the product name lead at display size', () => {
    expect(pdp).toMatch(/<h1[^>]*text-\[clamp\(/s);
    expect(pdp).not.toContain('aria-label="Breadcrumb"');
  });

  it('links the size guide, which the owner confirmed holds the shop\'s own measurements', () => {
    expect(pdp).toContain('href="/size-guide"');
    expect(read('src/components/shell/Footer.astro')).toContain('href: "/size-guide"');
  });

  it('puts the name and the price before the photo in reading order, so a phone shows them above its purchase bar', () => {
    const head = pdp.indexOf('<h1');
    const price = pdp.indexOf('data-pdp-price');
    const photo = pdp.indexOf('<figure');
    expect(head).toBeGreaterThan(0);
    expect(head).toBeLessThan(photo);
    expect(price).toBeLessThan(photo);
    // From md up the photo takes the first column and the text the second.
    expect(pdp).toMatch(/<figure[^>]*md:col-start-1/);
    expect(pdp).toMatch(/<h1[\s\S]{0,400}text-xl/);
  });

  it('never hides the name, the price or the stock words behind an entrance', () => {
    for (const tag of pdp.match(/<(?:h1|p|span|div)[^>]*>/g) ?? []) {
      if (/data-pdp-(?:price|stock|variant)|^<h1/.test(tag)) expect(tag).not.toContain('data-reveal');
    }
    // The parent of the price must not hide it either.
    expect(pdp).not.toMatch(/<div data-reveal[^>]*>\s*<p data-pdp-price/);
  });

  it('keeps the photo caption to the one honest sentence, so nothing small sits above a heading', () => {
    expect(pdp).not.toMatch(/<figcaption[^>]*>[\s\S]{0,200}<a /);
    expect(pdp).toContain('album');
  });

  it('never repeats the main photo in the rest of the collection', () => {
    expect(pdp).toContain('collectionPhoto ? collectionPhotos.slice(1) : collectionPhotos');
    expect(pdp).not.toMatch(/collectionPhotos\.map\(/);
  });

  it('replaces the bottom navigation with its purchase bar on a phone, instead of hiding it under the nav', () => {
    expect(pdp).toContain('sticky-cta');
    // A demo product has no purchase bar, so it keeps the navigation.
    expect(pdp).toMatch(/bottomNav=\{isDemo\}/);
    expect(layout).toContain('bottomNav = true');
    expect(layout).toMatch(/\{bottomNav && <BottomNav \/>\}/);
    expect(layout).toMatch(/bottomNav \? /);
    expect(css).not.toMatch(/\.sticky-cta\s*\{[^}]*(?:backdrop-filter|border-top)/);
  });

  it('moves with the same gentle entrances as the rest of the storefront', () => {
    expect(pdp).toContain('data-reveal-group');
    expect(pdp).not.toMatch(/fade-up|\bstagger\b/);
  });
});

describe('product page: order buttons', () => {
  const payload = (source: string) => (source.match(/data-add-to-cart=/g) ?? []).length;
  const buyLinks = (source: string) => (source.match(/data-pdp-buy\b/g) ?? []).length;

  it('renders the actions for the page and the phone bar, each one ready before any script runs', () => {
    expect(payload(pdp)).toBeGreaterThanOrEqual(2);
    expect(buyLinks(pdp)).toBeGreaterThanOrEqual(2);
    expect((pdp.match(/data-pdp-price/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(pdp).toContain('data-pdp-stock');
    expect(pdp).toContain('data-product-view');
    expect(pdp).toContain('disabled={outOfStock}');
    expect(pdp).not.toContain('define:vars');
  });

  it('tells a demo product apart in plain words and never offers it for order', () => {
    expect(pdp).toContain('Demo');
    expect(pdp).toContain('!isDemo && (');
  });

  it('says thank you in plain English when something is added to the cart', () => {
    expect(layout).not.toContain('to cart!');
    expect(layout).toContain('added to your cart');
  });

  it('names the collection, not its slug, in the search-engine breadcrumb', () => {
    expect(pdp).not.toMatch(/name: product\.categorySlug/);
    expect(pdp).toContain('categoryName');
  });
});

describe('stock words', () => {
  it('come from the real quantity only', () => {
    expect(stockLabel(0, 'In stock')).toBe('Out of stock');
    expect(stockLabel(2, 'In stock')).toBe('Only 2 left');
    expect(stockLabel(100, 'In stock')).toBe('In stock');
    // A card has nothing to say while the product is in stock.
    expect(stockLabel(100)).toBe('');
    expect(read('src/components/product/StockBadge.astro')).toContain('stockLabel(');
  });
});

describe('product view (a variant change updates the page without a reload)', () => {
  // The phone's purchase bar sits outside the product article, as on the page.
  const mount = () => {
    document.body.innerHTML = `
      <main>
      <article data-product-view data-product-id="p1" data-product-slug="bin-sayed-three-piece">
        <span data-pdp-variant>M</span>
        <p data-pdp-price>৳4,999</p>
        <p data-pdp-stock>In stock</p>
        <button type="button" data-add-to-cart='{"productId":"p1","variantId":"v1","title":"Bin Sayed Three-Piece","imageUrl":"/x.jpg","variantLabel":"M","unitPricePaisa":499900,"quantity":1,"availableQuantity":100}'><span data-add-label>Add to cart</span></button>
        <a data-pdp-buy href="/buy-now/bin-sayed-three-piece?variantId=v1">Buy now</a>
      </article>
      <section>rest of the page</section>
      <div class="sticky-cta">
        <p data-pdp-price>৳4,999</p>
        <button type="button" data-add-to-cart='{"productId":"p1","variantId":"v1","title":"Bin Sayed Three-Piece","imageUrl":"/x.jpg","variantLabel":"M","unitPricePaisa":499900,"quantity":1,"availableQuantity":100}'><span data-add-label>Add</span></button>
        <a data-pdp-buy href="/buy-now/bin-sayed-three-piece?variantId=v1">Buy now</a>
      </div>
      </main>`;
  };
  const change = (detail: object) => window.dispatchEvent(new CustomEvent('zb-variant-changed', { detail }));
  const addButtons = () => [...document.querySelectorAll<HTMLButtonElement>('[data-add-to-cart]')];
  const payloads = () => addButtons().map((b) => JSON.parse(b.dataset.addToCart!));
  const buyLinks = () => [...document.querySelectorAll<HTMLAnchorElement>('[data-pdp-buy]')];

  beforeEach(mount);

  it('clears a shoe selection, locks both actions, then restores the explicit buy path and labels', () => {
    for (const link of buyLinks()) link.dataset.buyPath = '/buy-now/bin-sayed-three-piece';
    applyVariant(document, { productId: 'p1', variantId: '', variantLabel: 'Choose a size', availableQuantity: 0, pricePaisa: 499900 });
    for (const button of addButtons()) {
      expect(button.disabled).toBe(true);
      expect(button.querySelector('[data-add-label]')?.textContent).toBe('Choose a size');
    }
    expect(payloads().every(item => item.variantId === '')).toBe(true);
    expect(buyLinks().every(link => !link.hasAttribute('href'))).toBe(true);
    applyVariant(document, { productId: 'p1', variantId: 'shoe-38', variantLabel: '38 / Black', availableQuantity: 1, pricePaisa: 499900 });
    expect(payloads().every(item => item.variantId === 'shoe-38' && item.variantLabel === '38 / Black')).toBe(true);
    expect(buyLinks().every(link => link.getAttribute('href') === '/buy-now/bin-sayed-three-piece?variantId=shoe-38')).toBe(true);
    expect(addButtons()[0].querySelector('[data-add-label]')?.textContent).toBe('Add to cart');
  });

  it('moves price, size, stock, both add buttons and both buy links to the new variant', () => {
    bindProductView();
    change({ productId: 'p1', variantId: 'v2', variantLabel: 'L', availableQuantity: 2, pricePaisa: 549900 });

    expect([...document.querySelectorAll('[data-pdp-price]')].map((n) => n.textContent)).toEqual(['৳5,499', '৳5,499']);
    expect(document.querySelector('[data-pdp-variant]')?.textContent).toBe('L');
    expect(document.querySelector('[data-pdp-stock]')?.textContent).toBe('Only 2 left');
    for (const item of payloads()) expect(item).toMatchObject({ productId: 'p1', variantId: 'v2', variantLabel: 'L', unitPricePaisa: 549900, availableQuantity: 2, title: 'Bin Sayed Three-Piece', imageUrl: '/x.jpg' });
    for (const link of buyLinks()) expect(link.getAttribute('href')).toBe('/buy-now/bin-sayed-three-piece?variantId=v2');
  });

  it('locks both actions when the chosen variant is sold out, and unlocks them again', () => {
    bindProductView();
    change({ productId: 'p1', variantId: 'v3', variantLabel: 'XL', availableQuantity: 0, pricePaisa: 499900 });
    expect(document.querySelector('[data-pdp-stock]')?.textContent).toBe('Out of stock');
    for (const button of addButtons()) {
      expect(button.disabled).toBe(true);
      expect(button.querySelector('[data-add-label]')?.textContent).toBe('Out of stock');
    }
    for (const link of buyLinks()) {
      expect(link.hasAttribute('href')).toBe(false);
      expect(link.getAttribute('aria-disabled')).toBe('true');
    }

    change({ productId: 'p1', variantId: 'v1', variantLabel: 'M', availableQuantity: 100, pricePaisa: 499900 });
    for (const button of addButtons()) expect(button.disabled).toBe(false);
    expect(addButtons()[0].querySelector('[data-add-label]')?.textContent).toBe('Add to cart');
    expect(addButtons()[1].querySelector('[data-add-label]')?.textContent).toBe('Add');
    for (const link of buyLinks()) expect(link.hasAttribute('href')).toBe(true);
  });

  it('ignores another product and a bad price', () => {
    bindProductView();
    change({ productId: 'other', variantId: 'v9', variantLabel: 'S', availableQuantity: 5, pricePaisa: 100 });
    expect(document.querySelector('[data-pdp-variant]')?.textContent).toBe('M');
    change({ productId: 'p1', variantId: 'v4', variantLabel: 'S', availableQuantity: 5, pricePaisa: -5 });
    expect(document.querySelector('[data-pdp-price]')?.textContent).toBe('৳4,999');
    expect(document.querySelector('[data-pdp-stock]')?.textContent).toBe('In stock');
  });

  it('can be applied straight to a root, and leaves a page without a product alone', () => {
    const root = document.querySelector<HTMLElement>('[data-product-view]')!;
    applyVariant(root, { productId: 'p1', variantId: 'v2', variantLabel: 'L', availableQuantity: 9, pricePaisa: 100000 });
    expect(document.querySelector('[data-pdp-price]')?.textContent).toBe('৳1,000');
    document.body.innerHTML = '<p>nothing here</p>';
    expect(() => bindProductView(document.implementation.createHTMLDocument(''))).not.toThrow();
  });
});
