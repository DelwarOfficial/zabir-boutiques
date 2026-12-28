// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(path, 'utf8');
const about = read('src/pages/about.astro');
const track = read('src/pages/order-track.astro');
const orders = read('src/pages/orders.astro');
const terms = read('src/pages/terms.astro');
const privacy = read('src/pages/privacy.astro');
const returns = read('src/pages/return-policy.astro');
const notFound = read('src/pages/404.astro');
const serverError = read('src/pages/500.astro');
const checkout = read('src/islands/GuestCheckout.tsx');

const OFF_SCALE = /uppercase|text-\[(?:[0-9]|1[0-2])(?:\.\d+)?px\]|\btext-xs\b|\btext-sm\b|\btext-2xl\b|\btext-4xl\b|\btext-5xl\b/;
const CHROME = /shell-card|rounded-(?:xl|2xl|3xl|lg|md)\b|shadow-(?:sm|md|lg|xl)\b|shadow-\[|\bchip\b|\bfade-up\b|\bstagger\b|→|bg-brand/;

const pages = { about, track, orders, terms, privacy, returns, notFound, serverError };

describe('the remaining storefront pages', () => {
  it('speak plain English to the customer, with no Bangla left', () => {
    for (const [name, file] of Object.entries(pages)) {
      expect(file, `${name}: Bangla left`).not.toMatch(/[\u0980-\u09F2\u09F4-\u09FF\u0964]/);
      expect(file, `${name}: an English title`).toMatch(/<h1 lang="en"[^>]*>[A-Za-z][^<]*<\/h1>/);
    }
  });

  it('keep to the page type scale and drop card chrome', () => {
    for (const [name, file] of Object.entries(pages)) {
      expect(file, name).not.toMatch(OFF_SCALE);
      expect(file, name).not.toMatch(CHROME);
    }
  });

  it('never nest a main inside the layout\'s main', () => {
    for (const name of ['terms', 'privacy', 'returns', 'notFound', 'serverError']) {
      expect(pages[name as keyof typeof pages], name).not.toContain('<main');
    }
  });
});

describe('about the shop', () => {
  it('takes the address and the Facebook link from the store settings', () => {
    expect(about).not.toMatch(/Shop 10|Rankin Street|facebook\.com\/zabirboutiques/);
    expect(about).toContain('loadPublicSettings(');
    expect(about).toContain("settings['store.social_facebook']");
    expect(about).toContain('<PurchaseInfo settings={settings} />');
  });

  it('offers the size exchange the owner confirmed, without inventing terms', () => {
    // Owner, 2026-12-28: a wrong size is exchanged if the piece comes back undamaged.
    expect(returns).toContain('We exchange');
    expect(returns).not.toMatch(/days|refund|percentage/);
  });

  it('shows real photographs of the shop', () => {
    expect(about).toContain('photosForCollection(');
    expect(about).not.toMatch(/stock|placeholder|unsplash/i);
  });
});

describe('looking up an order', () => {
  it('both pages post the same two fields to the same endpoint, unchanged', () => {
    for (const file of [track, orders]) {
      expect(file).toContain('method="post" action="/api/orders/track"');
      expect(file).toContain('name="phone"');
      expect(file).toContain('name="order_number"');
      expect(file).not.toContain('prerender');
      // The live facts and the way back to the shop sit under the form.
      expect(file).toContain('loadPublicSettings(');
      expect(file).toContain('<PurchaseInfo settings={settings} />');
      expect(file).toContain('<OtherCollections');
    }
  });

  it('the not-found page offers the collections as the way on', () => {
    expect(notFound).toContain('<OtherCollections');
    expect(notFound).toContain('href="/#collections"');
  });

  it('the track page still explains a payment outcome, in plain English, under the same nonce', () => {
    expect(track).toContain('id="payment-outcome"');
    expect(track).toContain('nonce={cspNonce}');
    for (const outcome of ['paid', 'pending', 'failed', 'cancelled']) expect(track).toContain(`${outcome}:`);
    expect(track).not.toMatch(/Payment received — thank you\.|Payment is still processing\. Check back|Payment could not be verified\. If money|Payment was cancelled\. You can retry/);
  });

  it('the checkout hands the order number over under the name the track page reads', () => {
    expect(checkout).toContain('/order-track?order_number=');
    expect(checkout).not.toContain('/order-track?number=');
  });
});
