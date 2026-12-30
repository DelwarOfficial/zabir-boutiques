// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { loadPublicSettings } from '../src/lib/server/public-settings-db';
import { PUBLIC_SETTINGS_DEFAULTS } from '../src/lib/public-settings';

const read = (path: string) => readFileSync(path, 'utf8');
const page = read('src/pages/buy-now/[slug].astro');
const form = read('src/islands/BuyNowLandingForm.tsx');
const route = read('src/pages/api/public/settings.ts');

const OFF_SCALE = /uppercase|text-\[(?:[0-9]|1[0-2])(?:\.\d+)?px\]|\btext-xs\b|\btext-sm\b|\btext-2xl\b|\btext-4xl\b|\btext-5xl\b/;
const CHROME = /rounded-(?:xl|2xl|3xl|\[20px\]|\[22px\])\b|shadow-(?:sm|md|lg|xl)\b|shadow-\[|border-t\b|ring-1|animate-pulse|fade-up|\bpop\b/;
// Pictographs used as interface: emoji, ticks in boxes, sparkle, and the like.
const SYMBOL_ICON = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{FE0F}]/u;

describe('buy-now page: it sells one product and invents nothing', () => {
  it('carries no made-up customer reviews', () => {
    expect(page).not.toMatch(/Tanvir|Hasib|Rafi|★|Customer feedback/);
  });

  it('carries no made-up size chart or fit advice for a product that has none', () => {
    expect(page).not.toMatch(/Waist|XXL|Slim fit|Size and fit|Size tips/);
  });

  it('carries no invented scarcity or urgency, and no copy written for the team', () => {
    expect(page).not.toMatch(/Limited stock|Selling fast|Order today|Ad traffic|Curated Everyday|trust-first|hassle-free/);
    expect(page).not.toMatch(/🔥|🎉/);
    expect(form).not.toContain('animate-pulse');
  });

  it('promises only what the owner confirmed: a size exchange and a confirmation by call or WhatsApp, and no delivery times', () => {
    // Owner, 2026-12-28: a wrong size is exchanged, and the shop confirms each order by phone or WhatsApp.
    expect(page).toContain('We exchange it');
    expect(page).toContain('call or message you on WhatsApp');
    // How many days delivery takes was never confirmed; the page is noindex, so it carries no FAQ schema.
    expect(page).not.toMatch(/working days|FAQPage|In-store pickup/);
    expect(form).not.toMatch(/SMS/);
    expect(form).toContain('confirm your order');
  });

  it('does not invent product claims', () => {
    expect(page).not.toMatch(/Premium fabric, smart fit|photo and reality/);
  });

  it('takes the phone number, the WhatsApp link and the delivery charge from the store settings', () => {
    expect(page).not.toMatch(/wa\.me\/\d|tel:\+|৳\s?\d|60\s*\/|₹|bg-\[#25D366\]/);
    expect(page).toContain('loadPublicSettings(');
    // The page hands the live settings to the shared facts block, which draws the links.
    expect(page).toContain('<PurchaseInfo settings={settings} />');
    const facts = read('src/components/product/PurchaseInfo.astro');
    expect(facts).toContain('whatsappHref(');
    expect(facts).toContain('data-store-phone');
    expect(facts).toContain('href={`tel:');
  });

  it('gives the form a picture that exists: the collection photo when the product has none of its own', () => {
    expect(page).toContain('productImageUrl={collectionPhoto?.src ?? primaryImage}');
  });

  it('tells the shopper what happens after the order, and no more', () => {
    expect(form).toContain('Order received');
    expect(form).toContain('email');
  });
});

describe('buy-now page: layout and scale', () => {
  it('keeps to the page type scale and the storefront corners, with no symbol icons', () => {
    for (const file of [page, form]) {
      expect(file).not.toMatch(OFF_SCALE);
      expect(file).not.toMatch(CHROME);
      expect(file).not.toMatch(SYMBOL_ICON);
    }
    // The shared .control class draws its own 10px corners, so the form styles its fields itself.
    expect(form).not.toMatch(/className=\{?["'`]control/);
  });

  it('puts the order form right after the product, on every screen', () => {
    const summary = page.indexOf('<h1');
    const formAt = page.indexOf('<BuyNowLandingForm');
    const photo = page.indexOf('<figure');
    expect(summary).toBeGreaterThan(0);
    expect(summary).toBeLessThan(formAt);
    expect(formAt).toBeLessThan(photo);
    expect(formAt).toBeLessThan(page.indexOf('<PhotoCredit'));
    // A phone reads name, form, then the photo; from lg up the photo leads the first column.
    expect(page).toMatch(/<figure[^>]*lg:col-start-1 lg:row-span-2/);
    expect(page).toMatch(/<header[^>]*lg:col-start-2 lg:row-start-1/);
    expect(page).toMatch(/<BuyNowLandingForm[\s\S]{0,200}client:load/);
  });

  it('shows the rest of the collection when a collection photo stands in for the product', () => {
    expect(page).toContain('photosForCollection(collectionPhoto.category).slice(1)');
    expect(page).not.toMatch(/collectionPhotos\.map\(/);
    expect(page).toContain('More photos');
    expect(page).toContain('more from the same collection');
  });

  it('drops its own stylesheet and its fixed bar: the shared shell carries the page', () => {
    expect(existsSync('src/styles/buy-now.css')).toBe(false);
    expect(page).not.toContain('bn-sticky-cta');
    expect(page).not.toMatch(/position:\s*fixed/);
  });

  it('keeps the session handling and the noindex exactly as they were', () => {
    expect(page).toContain('appendBuyNowSessionCookies(');
    expect(page).toContain('readBuyNowBindingCookie(');
    expect(page).toContain('readBuyNowSessionCookie(');
    expect(page).toContain('name="robots" content="noindex, follow"');
    expect(page).toContain('rel="canonical"');
    expect(page).toContain("newParams.delete(\"sid\")");
  });

  it('does not show a size colour that is only a placeholder', () => {
    expect(form).toMatch(/["']Default["']/);
    expect(form).toMatch(/color !== ["']Default["']/);
  });

  it('asks for the shopper first, offers a size only when there is a choice, and does not repeat the product on a phone', () => {
    expect(form.indexOf('autoComplete="name"')).toBeLessThan(form.indexOf('>Quantity</span>'));
    expect(form.indexOf('autoComplete="name"')).toBeLessThan(form.indexOf('Delivery area'));
    expect(form).toMatch(/variants && variants\.length > 1 && \(/);
    expect(form).toMatch(/hidden gap-4 sm:flex/);
  });
});

describe('public settings from the database', () => {
  const db = (rows: Array<{ key: string; value: string }> | null, fail = false) => ({
    prepare(sql: string) {
      const stmt = {
        bind: () => stmt,
        async all() {
          if (fail) throw new Error('no such table: site_settings');
          return { results: rows };
        },
      };
      return stmt;
    },
  }) as unknown as D1Database;

  it('start from the shared defaults and take whatever the owner has set', async () => {
    const settings = await loadPublicSettings(db([{ key: 'store.phone', value: '+8801700000000' }, { key: 'delivery_inside_dhaka_paisa', value: '' }]));
    expect(settings['store.phone']).toBe('+8801700000000');
    // A blank row is not a setting.
    expect(settings['delivery_inside_dhaka_paisa']).toBe(PUBLIC_SETTINGS_DEFAULTS['delivery_inside_dhaka_paisa']);
  });

  it('fall back to the defaults when the table cannot be read', async () => {
    expect(await loadPublicSettings(db(null, true))).toEqual(PUBLIC_SETTINGS_DEFAULTS);
  });

  it('are read through one loader by the API and the order page', () => {
    expect(route).toContain('loadPublicSettings(');
    expect(route).not.toContain('SELECT key, value FROM site_settings');
  });
});
