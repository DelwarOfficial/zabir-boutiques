import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The shopper-facing code, held to the rules a full UI review measured:
 * text on a token fill, field and choice borders a person can see, a focused
 * link that is not scrolled under the phone's bottom bar, and 44px targets.
 */
const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const walk = (dir: string, out: string[] = []): string[] => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name).replace(/\\/g, '/');
    if (e.isDirectory()) { if (e.name !== 'staff') walk(p, out); }
    else if (/\.(astro|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
};
// The shared primitives also serve the staff panel, which this change leaves alone.
const shopper = ['src/pages', 'src/components/shell', 'src/components/product', 'src/components/blog', 'src/islands']
  .flatMap((d) => walk(d))
  .concat(['src/components/primitives/DeliveryNotes.astro', 'src/components/primitives/Toast.astro']);
const files = Object.fromEntries(shopper.map((f) => [f, read(f)]));

describe('colour on the storefront', () => {
  it('never hardcodes white text on a token fill: the text takes --bg, which passes in both themes', () => {
    for (const [file, src] of Object.entries(files)) expect(src, file).not.toMatch(/text-white/);
    expect(read('src/components/shell/Header.astro')).toMatch(/bg-\[var\(--brand\)\][^"]*text-\[var\(--bg\)\]/);
    expect(read('src/components/shell/BottomNav.astro')).toMatch(/bg-\[var\(--brand\)\][^"]*text-\[var\(--bg\)\]/);
  });

  it('gives the search field the same placeholder colour as every other field', () => {
    expect(read('src/islands/Search.tsx')).toMatch(/<input[\s\S]*?className="[^"]*placeholder:text-\[var\(--muted\)\]/);
  });
});

describe('a control a person can see', () => {
  it('draws every field with a border that reaches 3:1, not the hairline', () => {
    for (const [file, src] of Object.entries(files)) {
      for (const tag of src.matchAll(/<(input|select|textarea)\b[\s\S]*?>/g)) {
        const classes = tag[0].match(/class(?:Name)?=["{]([^"}]*)/)?.[1] ?? '';
        if (!/\bborder\b/.test(classes)) continue;
        expect(classes, `${file}: ${tag[0].slice(0, 60)}`).toContain('border-[var(--line-strong)]');
        expect(classes, `${file}: ${tag[0].slice(0, 60)}`).not.toContain('border-[var(--line)]');
      }
      for (const field of src.matchAll(/const (FIELD|HELP_TEXT) = "([^"]*)"/g)) {
        if (/\bborder\b/.test(field[2])) expect(field[2], `${file}: ${field[1]}`).toContain('border-[var(--line-strong)]');
      }
    }
  });

  it('draws a choice that is not picked, and a quiet button, with the same border', () => {
    expect(read('src/islands/VariantSelector.tsx')).toMatch(/const open = 'border-\[var\(--line-strong\)\]/);
    expect(read('src/islands/AddToCartButton.tsx')).toMatch(/: "border border-\[var\(--line-strong\)\] bg-\[var\(--primary\)\]/);
    expect(read('src/components/product/SizeGuide.astro')).toMatch(/\[data-size-guide-tab\] \{\s*border-color: var\(--line-strong\)/);
  });
});

describe('keyboard focus on a phone', () => {
  it('leaves room for the fixed bottom bar when the browser scrolls a focused link into view', () => {
    // The same height the layout already pads the page by for the bar.
    expect(read('src/layouts/RootLayout.astro')).toMatch(/<html lang="en" class:list=\{\[bottomNav && "scroll-pb-\[calc\(5\.5rem_\+_env\(safe-area-inset-bottom\)\)\] md:scroll-pb-0"\]\}>/);
  });
});

describe('targets', () => {
  it('makes the phone number a 44px target: tap-44 only works on a flex link', () => {
    expect(read('src/components/product/PurchaseInfo.astro')).toMatch(/<a data-store-phone[^>]*class="tap-44 inline-flex items-center font-semibold text-\[var\(--brand\)\]/);
  });
});
