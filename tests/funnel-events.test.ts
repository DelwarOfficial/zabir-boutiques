// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { trackFunnel } from '../src/lib/funnel-client';

const vitals = readFileSync('src/pages/api/analytics/vitals.ts', 'utf8');

describe('funnel event client (C4)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    vi.stubGlobal('navigator', { sendBeacon: vi.fn() });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('uses sendBeacon with a JSON payload when available', () => {
    trackFunnel('add_to_cart', 4850);
    const beacon = (navigator as any).sendBeacon as ReturnType<typeof vi.fn>;
    expect(beacon).toHaveBeenCalledTimes(1);
    const [url, payload] = beacon.mock.calls[0];
    expect(url).toBe('/api/analytics/vitals');
    const parsed = JSON.parse(payload);
    expect(parsed.name).toBe('add_to_cart');
    expect(parsed.value).toBe(4850);
    expect(parsed.page).toBeTypeOf('string');
  });

  it('falls back to fetch keepalive when sendBeacon is missing', async () => {
    vi.stubGlobal('navigator', {});
    trackFunnel('purchase', 13150);
    await vi.waitFor(() => { expect(fetch).toHaveBeenCalled(); });
    expect((fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].keepalive).toBe(true);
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
