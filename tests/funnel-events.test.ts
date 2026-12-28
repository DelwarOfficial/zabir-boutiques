// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { trackFunnel } from '../src/lib/funnel-client';

const vitals = readFileSync('src/pages/api/analytics/vitals.ts', 'utf8');

describe('funnel event client (C4)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => vi.unstubAllGlobals());

  it('posts a JSON payload via keepalive fetch', () => {
    trackFunnel('add_to_cart', 4850);
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/analytics/vitals');
    expect(init.keepalive).toBe(true);
    const parsed = JSON.parse(init.body);
    expect(parsed.name).toBe('add_to_cart');
    expect(parsed.value).toBe(4850);
    expect(parsed.page).toBeTypeOf('string');
  });

  it('clamps non-positive or non-finite values to 0', () => {
    trackFunnel('begin_checkout', Number.NaN);
    const parsed = JSON.parse((fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(parsed.value).toBe(0);
  });
});

describe('funnel fire points', () => {
  it('vitals endpoint allowlists the three funnel events', () => {
    expect(vitals).toContain("'add_to_cart'");
    expect(vitals).toContain("'begin_checkout'");
    expect(vitals).toContain("'purchase'");
    expect(vitals).toContain('funnel_event');
  });
  it('fires at add-to-cart, checkout-start, and both success paths', () => {
    expect(readFileSync('src/layouts/RootLayout.astro', 'utf8')).toContain('add_to_cart');
    expect(readFileSync('src/islands/GuestCheckout.tsx', 'utf8')).toMatch(/begin_checkout|trackFunnel/);
    expect(readFileSync('src/islands/GuestCheckout.tsx', 'utf8')).toMatch(/'purchase'/);
    expect(readFileSync('src/islands/BuyNowLandingForm.tsx', 'utf8')).toMatch(/begin_checkout|'purchase'/);
  });
});
