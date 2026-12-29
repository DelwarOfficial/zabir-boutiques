import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { PUBLIC_SETTINGS_DEFAULTS, deliveryNote, whatsappHref } from '../src/lib/public-settings';

const read = (path: string) => readFileSync(path, 'utf8');
const shell = (file: string) => read(`src/components/shell/${file}`);

/**
 * Storefront redesign, page 1 (home + shared chrome).
 * Locks the decisions that keep the shop honest and readable: one source for
 * store contact details, delivery charges shown from settings, no
 * unverifiable claims, and plain chrome that never covers page content.
 */
describe('store settings have one source', () => {
  it('exposes delivery defaults in paisa, the unit checkout charges in', () => {
    expect(Number(PUBLIC_SETTINGS_DEFAULTS['delivery_inside_dhaka_paisa'])).toBe(7000);
    expect(Number(PUBLIC_SETTINGS_DEFAULTS['delivery_outside_dhaka_paisa'])).toBe(12000);
    expect(read('src/lib/server/public-settings-db.ts')).toContain('PUBLIC_SETTINGS_DEFAULTS');
  });

  it('prerendered pages take contact details from the shared defaults, never from copied literals', () => {
    for (const file of ['src/pages/index.astro', 'src/components/shell/Footer.astro', 'src/components/shell/Header.astro']) {
      const source = read(file);
      expect(source, `${file}: WhatsApp number`).not.toMatch(/wa\.me\/\d/);
      expect(source, `${file}: phone number`).not.toMatch(/tel:\+?\d|\+880[ \d-]{9,}/);
      expect(source, file).toContain('PUBLIC_SETTINGS_DEFAULTS');
    }
  });
});

describe('delivery note', () => {
  it('turns the WhatsApp setting into a safe link, whatever form the owner typed it in', () => {
    expect(whatsappHref('https://wa.me/8801985516000')).toBe('https://wa.me/8801985516000');
    expect(whatsappHref('8801985516000')).toBe('https://wa.me/8801985516000');
    expect(whatsappHref('+880 1985-516000')).toBe('https://wa.me/8801985516000');
    expect(whatsappHref('wa.me/8801985516000')).toBe('https://wa.me/8801985516000');
    expect(whatsappHref('')).toBeNull();
    expect(whatsappHref('javascript:alert(1)')).toBeNull();
    expect(whatsappHref('hello')).toBeNull();
  });

  const settings = { delivery_inside_dhaka_paisa: '7000', delivery_outside_dhaka_paisa: '12000' };

  it('states the real charge for each zone from settings', () => {
    expect(deliveryNote(settings, 'inside')).toBe('Delivery within Dhaka ৳70');
    expect(deliveryNote(settings, 'outside')).toBe('Delivery outside Dhaka ৳120');
  });

  it('reads free delivery as free', () => {
    expect(deliveryNote({ delivery_inside_dhaka_paisa: '0' }, 'inside')).toBe('Free delivery within Dhaka');
  });

  it('falls back to a true sentence when the charge is missing or not a whole number', () => {
    for (const bad of [{}, { delivery_inside_dhaka_paisa: '' }, { delivery_inside_dhaka_paisa: 'free' }, { delivery_inside_dhaka_paisa: '-5' }]) {
      expect(deliveryNote(bad, 'inside')).toBe('Delivery charge shown at checkout');
    }
  });

  it('does not print a charge that can only be a units mistake (migration 0037 seeded 70 and 150 as paisa)', () => {
    expect(deliveryNote({ delivery_inside_dhaka_paisa: '70' }, 'inside')).toBe('Delivery charge shown at checkout');
    expect(deliveryNote({ delivery_outside_dhaka_paisa: '150' }, 'outside')).toBe('Delivery charge shown at checkout');
    // Free is a real choice, and a real fee is shown.
    expect(deliveryNote({ delivery_inside_dhaka_paisa: '0' }, 'inside')).toBe('Free delivery within Dhaka');
    expect(deliveryNote({ delivery_inside_dhaka_paisa: '6000' }, 'inside')).toBe('Delivery within Dhaka ৳60');
  });

  it('shows two different zone charges side by side, but a shared sentence only once', () => {
    const notes = read('src/components/primitives/DeliveryNotes.astro');
    expect(notes).toMatch(/data-delivery-note="inside"/);
    expect(notes).toMatch(/data-delivery-note="outside"/);
    expect(notes).toContain('hidden={inside === outside}');
    expect(notes).toContain('data-delivery-note-extra');
    expect(read('src/pages/index.astro')).toContain('<DeliveryNotes');
    expect(read('src/scripts/storefront-events.ts')).toContain('data-delivery-note-extra');
  });

  it('home hydrates its contact details and delivery note from /api/public/settings', () => {
    const home = read('src/pages/index.astro');
    expect(home).toContain('data-store-whatsapp');
    expect(home).toContain('data-store-address');
    // The two zone notes live in one shared component, so home and the product page cannot drift.
    expect(home).toContain('<DeliveryNotes');
    const events = read('src/scripts/storefront-events.ts');
    expect(events).toContain('/api/public/settings');
    expect(events).toContain('data-store-whatsapp');
    expect(events).toContain('data-delivery-note');
  });
});

describe('home makes no claim it cannot verify', () => {
  it('shows the follower count the owner confirmed, and no icon trust cards', () => {
    const home = read('src/pages/index.astro');
    // Owner, 2026-12-28: the 695K+ follower count is real.
    expect(home).toContain('695K+ followers');
    expect(home).not.toMatch(/Daily arrivals/i);
    expect(home).not.toMatch(/shine-card/);
  });
});

describe('shared chrome is plain and readable', () => {
  it('header, category rail, bottom nav and footer use no glass, blur, shadow or outlined box', () => {
    for (const file of ['Header.astro', 'CategoryRail.astro', 'BottomNav.astro', 'Footer.astro']) {
      expect(shell(file), file).not.toMatch(/glass-nav|backdrop-blur|shadow-|ring-1|backdrop-filter/);
    }
    expect(read('src/layouts/RootLayout.astro')).not.toMatch(/glass-nav|backdrop-blur/);
  });

  it('keeps no text smaller than 13px and no uppercase tracking in the chrome', () => {
    for (const file of ['Header.astro', 'CategoryRail.astro', 'BottomNav.astro', 'Footer.astro']) {
      expect(shell(file), file).not.toMatch(/text-\[(?:[0-9]|1[0-2])px\]|\btext-xs\b/);
      expect(shell(file), file).not.toMatch(/uppercase/);
    }
  });

  it('keeps the ids and attributes the settings hydration and a11y tests rely on', () => {
    const header = shell('Header.astro');
    expect(header).toContain('id="header-phone-link"');
    expect(header).toContain('id="announcement-bar"');
    expect(header).toContain("s['announcement_message']");
    expect(shell('BottomNav.astro')).toMatch(/aria-current/);
    expect(shell('BottomNav.astro')).toContain('safe-bottom');
  });

  it('the install prompt sits in the page flow, in plain English, instead of over the content', () => {
    const root = read('src/layouts/RootLayout.astro');
    const start = root.indexOf('id="pwa-install-hint"');
    const prompt = root.slice(start, root.indexOf('id="pwa-install-btn"'));
    expect(prompt).not.toMatch(/\bfixed\b/);
    expect(prompt).not.toMatch(/shadow-|border/);
    expect(root).toContain('Add to home screen');
  });

  it('phones get the real search field in the header; nothing links to the missing /categories/all page', () => {
    const header = shell('Header.astro');
    expect(header).not.toContain('/categories/all');
    const search = header.slice(header.indexOf('id="header-search"'), header.indexOf('id="header-search"') + 160);
    expect(search).not.toMatch(/\bhidden\b/);
    expect(search).toContain('basis-full');
  });

  it('the category rail lists the main collections; sub-filters appear only on their own category page, from md up', () => {
    const rail = shell('CategoryRail.astro');
    expect(rail).toContain('item.parent === activeSlug');
    expect(rail).toMatch(/hidden md:inline-flex/);
  });

  it('only the compact header bar sticks on mobile; the category rail never sticks', () => {
    // Mobile brief: a 56-64px sticky bar (menu, logo, bag) with the search
    // collapsing away once scrolled; desktop stays static as before.
    expect(shell('Header.astro')).toContain('sticky top-0 z-40');
    expect(shell('Header.astro')).toContain('md:static');
    expect(shell('CategoryRail.astro')).not.toMatch(/\bsticky\b/);
  });

  it('secondary text on a tone-stepped surface uses the darker ink so it passes 4.5:1', () => {
    expect(shell('Footer.astro')).not.toContain('text-[var(--muted)]');
    const root = read('src/layouts/RootLayout.astro');
    const hint = root.slice(root.indexOf('id="pwa-install-hint"'), root.indexOf('id="pwa-install-btn"'));
    expect(hint).not.toContain('text-[var(--muted)]');
  });
});

describe('product cards', () => {
  it('carry no card chrome and keep every label at 13px or larger', () => {
    const card = read('src/components/product/ProductCard.astro');
    expect(card).not.toMatch(/shine-card|ring-1|shadow-|border-\[/);
    expect(card).not.toMatch(/text-\[(?:[0-9]|1[0-2])px\]|\btext-xs\b/);
    // Short enough to fit a half-width phone card without clipping.
    expect(card).toContain("'Add to cart'");
    expect(card).not.toMatch(/[\u0980-\u09FF]/);
  });

  it('show price, saving and stock as plain readable text', () => {
    const price = read('src/components/product/PriceDisplay.astro');
    expect(price).not.toMatch(/chip|uppercase|text-\[(?:[0-9]|1[0-2])px\]|\btext-xs\b/);
    const stock = read('src/components/product/StockBadge.astro');
    expect(stock).not.toMatch(/pulse-ring|chip/);
    expect(stock).not.toMatch(/text-\[(?:[0-9]|1[0-2])px\]/);
  });
});
