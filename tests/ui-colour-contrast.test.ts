import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Every colour pair the storefront puts text or a control border on, measured in
 * both themes from the real tokens in src/styles/global.css.
 *
 * WCAG 2.2 AA asks 4.5:1 for text and 3:1 for the boundary of a control. A colour
 * that passes in the light theme can fail in the dark one: the brand gold turns
 * from dark to light, so white text on a brand badge went from 5.9:1 to 2.0:1.
 */
const css = readFileSync('src/styles/global.css', 'utf8');

function theme(marker: string): Record<string, string> {
  const open = css.indexOf('{', css.indexOf(marker));
  const body = css.slice(open, css.indexOf('}', open));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}
const light = theme('Semantic Design Tokens (Light)');
const dark = theme('Semantic Design Tokens (Dark)');

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
// A status tint: a little of one colour over a surface.
const over = (tint: string, base: string, alpha: number) => '#' + channels(tint).map((c, i) => Math.round(c * alpha + channels(base)[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('');

const TEXT: [fg: string, bg: string, where: string][] = [
  ['ink', 'bg', 'body text'],
  ['ink', 'surface-soft', 'text on soft cards and buttons'],
  ['ink-secondary', 'bg', 'secondary text'],
  ['ink-secondary', 'surface-soft', 'the footer tagline, notes on soft surfaces'],
  ['muted', 'bg', 'small notes and placeholders'],
  ['muted', 'surface-soft', 'the search placeholder on its soft field'],
  ['brand', 'bg', 'links'],
  ['brand', 'surface-soft', 'links on soft surfaces'],
  ['brand-strong', 'bg', 'a link on hover'],
  ['success', 'bg', 'status text: Saved., a coupon applied'],
  ['success', 'surface-soft', 'status text on a soft surface'],
  ['danger', 'bg', 'error text'],
  ['danger', 'surface-soft', 'Clear cart'],
  ['bg', 'brand', 'the cart count on its brand badge'],
  ['bg', 'success', 'a confirmation on a success fill'],
  ['bg', 'danger', 'an action on a danger fill'],
];
const ON_TINT: [fg: string, where: string][] = [['success', 'a success note on its tint'], ['danger', 'an error alert on its tint']];
const BORDERS: [line: string, surface: string][] = [['line-strong', 'bg'], ['line-strong', 'surface-soft']];

describe.each([['light', light], ['dark', dark]] as const)('%s theme', (name, t) => {
  it.each(TEXT)('%s on %s reaches 4.5:1 (%s)', (fg, bg, where) => {
    expect(t[fg], `${name}: token --${fg}`).toMatch(/^#[0-9a-f]{6}$/i);
    expect(t[bg], `${name}: token --${bg}`).toMatch(/^#[0-9a-f]{6}$/i);
    expect(contrast(t[fg], t[bg]), `${name}: ${where}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(ON_TINT)('%s on a ten-percent tint of itself reaches 4.5:1 (%s)', (fg, where) => {
    expect(contrast(t[fg], over(t[fg], t['bg'], 0.1)), `${name}: ${where}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(BORDERS)('a %s border on %s reaches 3:1', (line, surface) => {
    expect(t[line], `${name}: token --${line}`).toMatch(/^#[0-9a-f]{6}$/i);
    expect(contrast(t[line], t[surface])).toBeGreaterThanOrEqual(3);
  });
});
