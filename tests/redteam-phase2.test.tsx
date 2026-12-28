// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VariantSelector } from '../src/islands/VariantSelector';
import { GET as variantsEndpoint } from '../src/pages/api/products/variants';
import { env } from './stubs/cloudflare-workers';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const k of Object.keys(env as any)) delete (env as any)[k];
});

const baseProps = {
  productId: 'prod-1',
  baseVariantId: 'v-m-red',
  baseVariantLabel: 'M / Red',
  basePricePaisa: 500000,
  baseAvailableQuantity: 3,
};

describe('Phase 2 real variants', () => {
  it('uses fetched real variants and emits the real variant id on selection', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        variants: [
          { id: 'v-s-red', size: 'S', color: 'Red', availableQuantity: 2, pricePaisa: 500000 },
          { id: 'v-m-red', size: 'M', color: 'Red', availableQuantity: 3, pricePaisa: 500000 },
          { id: 'v-m-blue', size: 'M', color: 'Blue', availableQuantity: 1, pricePaisa: 510000 },
        ],
      }),
    })));
    const events: any[] = [];
    const onChange = (e: Event) => events.push((e as CustomEvent).detail);
    window.addEventListener('zb-variant-changed', onChange);
    render(<VariantSelector {...baseProps} />);
    const sizeS = await screen.findByRole('button', { name: 'S' });
    fireEvent.click(sizeS);
    await waitFor(() => expect(events.some((d: any) => d.variantId === 'v-s-red')).toBe(true));
    expect(events.some((d: any) => String(d.variantId).includes('-size-'))).toBe(false);
    window.removeEventListener('zb-variant-changed', onChange);
  });

  it('renders no fabricated options when the API returns no variants', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, variants: [] }) })));
    render(<VariantSelector {...baseProps} />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Emerald' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'XL' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'S' })).toBeNull();
  });

  it('variants API clamps availability at zero and maps rows', async () => {
    (env as any).DB = {
      prepare(_sql: string) {
        const stmt: any = {
          bind(..._args: any[]) { return stmt; },
          async all() {
            return { results: [
              { id: 'v1', size: 'M', color: 'Red', price_paisa: 500000, available: -3 },
              { id: 'v2', size: 'L', color: null, price_paisa: 500000, available: 4 },
            ] };
          },
        };
        return stmt;
      },
    };
    const res = await variantsEndpoint({ url: new URL('http://localhost/api/products/variants?productId=prod-1'), request: new Request('http://localhost/api/products/variants?productId=prod-1') } as any);
    const body = await res.json();
    expect(body.variants[0]).toMatchObject({ id: 'v1', availableQuantity: 0 });
    expect(body.variants[1]).toMatchObject({ id: 'v2', availableQuantity: 4 });
  });
});
