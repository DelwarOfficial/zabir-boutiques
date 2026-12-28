// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { deliveryPaisa } from '../src/lib/public-settings';
import { deliveryPaisa as fromServerModule } from '../src/lib/server/public-settings-db';

const read = (path: string) => readFileSync(path, 'utf8');
const drawer = read('src/islands/CartDrawer.tsx');
const content = read('src/islands/CartContent.tsx');
const page = read('src/pages/cart.astro');
const nav = read('src/components/shell/BottomNav.astro');
const events = read('src/scripts/storefront-events.ts');

const OFF_SCALE = /uppercase|text-\[(?:[0-9]|1[0-2])(?:\.\d+)?px\]|\btext-xs\b|\btext-sm\b|\btext-2xl\b|\btext-4xl\b|\btext-5xl\b/;
// Cards, lines, glows and pictographs have no place in the cart.
const CHROME = /shell-card|rounded-(?:xl|2xl)\b|shadow-(?:sm|md|lg|xl)\b|shadow-\[|border-[bt]\b|backdrop-blur|\bfade-in\b|[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
const BANGLA = /[\u0980-\u09F2\u09F4-\u09FF\u0964]/;

describe('cart drawer and cart page speak plain English', () => {
  it('carry no Bangla, and no dangling "..." or server jargon', () => {
    for (const file of [drawer, content]) {
      expect(file).not.toMatch(BANGLA);
      expect(file).not.toMatch(/'\.\.\.'|offline cart|Estimated Shipping/);
    }
    expect(drawer).toContain('Cart');
    expect(content).toContain('Checkout');
  });

  it('keep to the page type scale and drop card chrome and symbol icons', () => {
    for (const file of [drawer, content, page]) expect(file).not.toMatch(OFF_SCALE);
    for (const file of [drawer, content, page]) {
      // The bottom sheet's own tested top corners are the one exception.
      expect(file.replace('max-sm:rounded-t-3xl', '')).not.toMatch(CHROME);
    }
  });
});

describe('cart: the delivery charge comes from the store settings', () => {
  it('is never a number written in the cart', () => {
    expect(drawer).not.toMatch(/\b7000\b|\b13000\b|৳\s?\d/);
    expect(content).not.toMatch(/\b7000\b|\b13000\b|৳\s?\d/);
    expect(drawer).toContain('deliveryPaisa(');
    expect(content).toMatch(/PUBLIC_SETTINGS_DEFAULTS\[["']delivery_inside_dhaka_paisa["']\]/);
  });

  it('is read once per page and handed to the drawer', () => {
    expect(events).toContain('zb-settings');
    expect(events).toContain('__zbSettings');
    expect(drawer).toContain("'zb-settings'");
    // The old page stopped before fetching when nothing on it needed hydrating.
    expect(events).not.toMatch(/if \(!whatsappLinks\.length && !addressNodes\.length/);
  });

  it('reads the setting as integer paisa, or the fallback when it is not one', () => {
    expect(deliveryPaisa({ delivery_inside_dhaka_paisa: '7000' }, 'inside', 1)).toBe(7000);
    expect(deliveryPaisa({ delivery_outside_dhaka_paisa: '150' }, 'outside', 1)).toBe(150);
    expect(deliveryPaisa({ delivery_inside_dhaka_paisa: '' }, 'inside', 7000)).toBe(7000);
    expect(deliveryPaisa({}, 'outside', 13000)).toBe(13000);
    // One function serves the server pages and the browser.
    expect(fromServerModule).toBe(deliveryPaisa);
  });

  it('no longer prints a delivery charge inside the cart page; the shared facts block states it', () => {
    expect(content).not.toMatch(/Inside Dhaka|Outside Dhaka|Delivery charged by zone/);
    expect(page).toContain('loadPublicSettings(');
    expect(page).toContain("deliveryPaisa(settings, 'inside',");
    expect(page).toContain("<PurchaseInfo settings={settings} />");
    expect(page).toContain("waNumber={settings['store.social_whatsapp']}");
    expect(page).not.toMatch(/wa\.me\/\d|SELECT value FROM site_settings WHERE key = 'delivery/);
  });

  it('always shows the way on: the collections, with their own photos, under the cart', () => {
    expect(page).toContain('<OtherCollections');
    expect(page).toContain('title="Collections"');
    // A short statement at display size, the same as the listing pages.
    expect((content.match(/<h1[^>]*text-\[clamp\(2\.75rem,5\.2vw,4\.5rem\)\]/g) ?? []).length).toBe(2);
  });
});

describe('cart drawer: usable by everyone', () => {
  it('names every quantity button and what it does', () => {
    for (const file of [drawer, content]) {
      expect(file).toMatch(/["']Decrease quantity["']/);
      expect(file).toMatch(/["']Increase quantity["']/);
      expect(file).toMatch(/["']Remove item["']/);
    }
    expect(drawer).toContain('aria-label="Close cart"');
  });

  it('shows a place-holder instead of a broken picture', () => {
    const image = read('src/islands/CartImage.tsx');
    expect(image).toContain('No photo');
    expect(image).toContain('onError');
    expect(drawer).toContain('<CartImage');
    expect(content).toContain('<CartImage');
  });

  it('keeps the bottom-sheet classes and the dialog behaviour the shell tests rely on', () => {
    expect(drawer).toContain('sheet-up');
    expect(drawer).toContain('max-sm:max-h-[88dvh]');
    expect(drawer).toContain('max-sm:rounded-t-3xl');
    expect(drawer).toContain('role="dialog"');
    expect(drawer).toMatch(/Escape/);
  });
});

describe('finding the cart', () => {
  it('the bottom navigation opens the cart page, and that page says what it is', () => {
    expect(nav).toContain('href: "/cart"');
    expect(nav).not.toContain('href: "/checkout"');
    expect(nav).toContain("startsWith(\"/cart\")");
    expect(page).toContain('Cart');
    expect(page).toMatch(/title="Cart \| Zabir Boutiques"/);
  });
});
