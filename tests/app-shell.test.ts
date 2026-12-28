import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync('src/styles/global.css', 'utf8');
const header = readFileSync('src/components/shell/Header.astro', 'utf8');
const root = readFileSync('src/layouts/RootLayout.astro', 'utf8');
const nav = readFileSync('src/components/shell/BottomNav.astro', 'utf8');

describe('app shell (Phase 1)', () => {
  it('headings balance and body text uses pretty wrapping', () => {
    expect(css).toMatch(/text-wrap:\s*balance/);
    expect(css).toMatch(/text-wrap:\s*pretty/);
  });

  it('images get a neutral dark-aware hairline outline', () => {
    expect(css).toMatch(/outline:\s*1px solid rgba\(0, 0, 0, 0\.08\)/);
    expect(css).toMatch(/outline:\s*1px solid rgba\(255, 255, 255, 0\.08\)/);
  });

  it('storefront app bar is a plain opaque bar: no glass blur, no scroll shadow', () => {
    expect(header).not.toMatch(/glass-nav|backdrop-blur|is-scrolled/);
    expect(header).toContain('bg-[var(--bg)]');
  });

  it('mobile main padding clears the bottom nav + home-indicator safe area', () => {
    expect(root).toMatch(/calc\(5\.5rem_\+_\env\(safe-area-inset-bottom\)\)/);
    expect(nav).toContain('safe-bottom');
    expect(css).toContain('safe-bottom');
  });

  it('bottom nav marks the active page for a11y', () => {
    expect(nav).toContain('aria-current');
  });
});
