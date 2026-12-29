// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(path, 'utf8');
const island = read('src/islands/GuestCheckout.tsx');
const page = read('src/pages/checkout.astro');
const skeleton = read('src/components/checkout/CheckoutSkeleton.astro');

const OFF_SCALE = /uppercase|text-\[(?:[0-9]|1[0-2])(?:\.\d+)?px\]|\btext-xs\b|\btext-sm\b|\btext-2xl\b|\btext-4xl\b|\btext-5xl\b/;
const CHROME = /shell-card|rounded-(?:xl|2xl|3xl|lg|md)\b|shadow-(?:sm|md|lg|xl)\b|shadow-\[|ring-1|border-[bt]\b|backdrop-blur|\bfade-in\b|\bfade-up\b|\bstagger\b|\bpop\b|pulse-ring|\bchip\b|className="control|animate-pulse/;
const SYMBOL_ICON = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{FE0F}]/u;
const BANGLA = /[\u0980-\u09F2\u09F4-\u09FF\u0964]/;

describe('checkout speaks plain English and keeps what the tests already hold', () => {
  it('carries no Bangla and names the two things the shopper came for', () => {
    expect(island).not.toMatch(BANGLA);
    expect(island).toContain('Place your order');
    expect(island).toContain('Your cart is empty');
    // The old engineering-flavoured and made-up lines stay out.
    expect(island).not.toMatch(/Place order without login|No OTP|offline cart|Reserving stock|In-store pickup/);
  });

  it('keeps to the page type scale with no card chrome or symbol icons', () => {
    for (const file of [island, page, skeleton]) {
      expect(file).not.toMatch(OFF_SCALE);
      expect(file).not.toMatch(CHROME);
      expect(file).not.toMatch(SYMBOL_ICON);
    }
  });

  it('never prints a delivery charge or a delivery promise of its own', () => {
    expect(island).not.toMatch(/৳\s?\d|In-store pickup|Inside Dhaka ৳|A\.K Famous/);
    // The success screen says what happens: the receipt email, and the shop's
    // confirmed practice of confirming an order by phone or WhatsApp. Never an SMS promise.
    expect(island).toContain('on its way to your email');
    expect(island).toContain('call or message you on WhatsApp to confirm');
    expect(island).not.toMatch(/by SMS|SMS confirmation/);
  });

  it('keeps every string and expression the checkout tests are written against', () => {
    for (const kept of [
      'Order placed!', 'Track order', 'Ordered before?', 'news of new arrivals and offers', '/api/me/consent',
      'coupon_code: couponCode || undefined', 'buildWhatsAppOrderUrl', 'begin_checkout', "'purchase'",
      'calculateVatPaisa(Math.max(0, cart.subtotalPaisa - couponDiscount)', 'freeDeliveryThreshold', 'orderableOnServer',
    ]) {
      expect(island).toContain(kept);
    }
    expect(island).toMatch(/cart\.subtotalPaisa >= freeDeliveryThreshold/);
    expect(island).toMatch(/VAT/i);
    // The displayed charge follows the same address rule as the server.
    expect(island).toContain('resolveShippingZone(address)');
    expect(island).toContain('Delivery area is based on your address');
    expect(island).not.toContain('style={{');
  });

  it('names its quantity buttons in English', () => {
    expect(island).toMatch(/["']Increase quantity["']/);
    expect(island).toMatch(/["']Decrease quantity["']/);
    expect(island).toMatch(/["']Remove item["']/);
  });
});

describe('checkout page', () => {
  it('reads the delivery charges and the WhatsApp number through the shared loader and shows the shared facts', () => {
    expect(page).toContain('loadPublicSettings(');
    expect(page).toContain("deliveryPaisa(settings, 'inside',");
    expect(page).toContain("deliveryPaisa(settings, 'outside',");
    expect(page).toContain("waNumber={settings['store.social_whatsapp']}");
    expect(page).toContain('<PurchaseInfo settings={settings} />');
    expect(page).not.toMatch(/SELECT value FROM site_settings WHERE key = '(delivery|store\.social_whatsapp)/);
    expect(page).not.toContain('is:inline');
    expect(page).toMatch(/GuestCheckout\s+client:load/);
  });

  it('hands the bottom of a phone over to the order button, and always offers the way back', () => {
    expect(page).toContain('bottomNav={false}');
    expect(page).toContain('<OtherCollections');
    // The bar is a child of the form itself, so it can stick from the top of a long form.
    const bar = island.indexOf('sticky bottom-0');
    const lastSection = island.lastIndexOf('</section>', bar);
    const formClose = island.indexOf('</form>');
    expect(bar).toBeGreaterThan(lastSection);
    expect(bar).toBeLessThan(formClose);
  });

  it('tells the shopper about the phone number in plain English', () => {
    const phone = read('src/lib/phone.ts');
    expect(phone).not.toMatch(BANGLA);
    expect(phone).toContain('Example: 017XXXXXXXX');
  });
});
