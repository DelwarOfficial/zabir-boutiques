import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync('src/styles/global.css', 'utf8');
const drawer = readFileSync('src/islands/CartDrawer.tsx', 'utf8');
const pdp = readFileSync('src/pages/products/[slug].astro', 'utf8');

describe('mobile sheets + sticky CTAs (Phase 2)', () => {
  it('cart drawer becomes an animated bottom sheet on mobile', () => {
    expect(css).toContain('@keyframes sheet-up');
    expect(css).toMatch(/@media \(max-width: 639px\)[\s\S]*\.sheet-up/);
    expect(drawer).toContain('sheet-up');
    expect(drawer).toContain('max-sm:max-h-[88dvh]');
    expect(drawer).toContain('max-sm:rounded-t-3xl');
  });

  it('PDP keeps its mobile sticky purchase bar (thumb zone)', () => {
    expect(pdp).toContain('sticky-cta');
  });

  it('cart drawer keeps a11y: dialog role, focus trap, Esc close', () => {
    expect(drawer).toContain('role="dialog"');
    expect(drawer).toMatch(/Escape/);
    expect(drawer).toMatch(/focus/);
  });
});
