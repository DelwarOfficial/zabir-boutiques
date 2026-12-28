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
const ENGLISH = /Place order without login|Guest checkout|Cash on Delivery by default|No OTP|My orders|Customer Name|Phone Number|Email Address|Shipping Address|Payment Method|Review &amp; Place Order|>Contact<|>Delivery<|>Payment<|Cart Summary|Your offline cart is empty|Subtotal|\bShipping\b|Discount \(|>Total<|Reserving stock|Place Order|Redirecting to payment|Receipt will be sent|Confirmed from your address|COD by default|In-store pickup|aria-label="(Customer phone|Verification code|Increase quantity|Decrease quantity|Remove item|Maximum available quantity|Phone used for a previous order)"/;

describe('checkout speaks Bangla and keeps what the tests already hold', () => {
  it('carries no English customer copy', () => {
    expect(island).not.toMatch(ENGLISH);
    expect(island).toContain('অর্ডার করুন');
    expect(island).toContain('কার্ট খালি');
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
    // The success screen says what the system does: the receipt email.
    expect(island).toContain('ইমেইলে পাঠানো হবে');
    expect(island).not.toMatch(/এসএমএস\/WhatsApp-এ পৌঁছে যাবে/);
  });

  it('keeps every string and expression the checkout tests are written against', () => {
    for (const kept of [
      'অর্ডার সফল!', 'অর্ডার ট্র্যাক করুন', 'আগে অর্ডার করেছেন?', 'নতুন পোশাক ও অফারের খবর', '/api/me/consent',
      'coupon_code: couponCode || undefined', 'buildWhatsAppOrderUrl', 'begin_checkout', "'purchase'",
      'calculateVatPaisa(Math.max(0, cart.subtotalPaisa - couponDiscount)', 'freeDeliveryThreshold', 'orderableOnServer',
    ]) {
      expect(island).toContain(kept);
    }
    expect(island).toMatch(/cart\.subtotalPaisa >= freeDeliveryThreshold/);
    expect(island).toMatch(/VAT/i);
    // The zone shown is an estimate until the server reads the address.
    expect(island.toLowerCase()).toContain('estimated');
    expect(island).not.toContain('style={{');
  });

  it('names its quantity buttons in Bangla', () => {
    expect(island).toMatch(/["']একটি বাড়ান["']/);
    expect(island).toMatch(/["']একটি কমান["']/);
    expect(island).toMatch(/["']বাদ দিন["']/);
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

  it('tells the shopper about the phone number in Bangla', () => {
    const phone = read('src/lib/phone.ts');
    expect(phone).not.toMatch(/Example: 017|Valid number|Use 013-019/);
    expect(phone).toContain('উদাহরণ: 017XXXXXXXX');
  });
});
