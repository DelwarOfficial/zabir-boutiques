// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { render, waitFor, act } from '@testing-library/react';
import { useLocalCart } from '../src/hooks/useLocalCart';
import { CART_STORAGE_KEY, CART_VERSION_KEY, clearCartEverywhere, syncCartToServer } from '../src/lib/cart-store';

const ITEM = { variantId: 'v1', productId: 'p1', title: 'Kurti', imageUrl: '/k.jpg', variantLabel: 'M', unitPricePaisa: 249900, quantity: 1, availableQuantity: 100 };

// The cart contract as /api/cart and the cart object apply it: a request that
// claims a version other than the server's is refused and answered with 200 and
// the unchanged cart. A request that claims no version is always carried out.
function cartServer() {
  let items: typeof ITEM[] = [ITEM];
  let version = 2;
  const carryOut = (body: Record<string, unknown>) => {
    if (body.action === 'contact') version += 1;
    if (body.action === 'clear') { items = []; version += 1; }
    return { ok: true, items, currentVersion: version };
  };
  return {
    async post(body: Record<string, unknown>) {
      if (typeof body.clientVersion === 'number' && body.clientVersion !== version) return { ok: true, items, currentVersion: version };
      return carryOut(body);
    },
    async get() {
      return { ok: true, hasSession: true, items, currentVersion: version };
    },
  };
}

const savedCart = () => JSON.parse(localStorage.getItem(CART_STORAGE_KEY) ?? 'null');

// Reads the cart the way the header and the pages do.
let cartApi: ReturnType<typeof useLocalCart> | null = null;
function Probe() {
  cartApi = useLocalCart();
  return <p>{cartApi.itemCount}</p>;
}

afterEach(() => {
  vi.unstubAllGlobals();
  cartApi = null;
});

describe('the cart stays empty once it is cleared', () => {
  it('clear() empties the saved cart even when the server cart has moved on, as it does during checkout', async () => {
    const server = cartServer();
    // The server acts when the request arrives, whether or not the caller reads the answer.
    vi.stubGlobal('fetch', vi.fn(async (_input: any, init?: any) => {
      const answer = init?.method === 'POST' ? await server.post(JSON.parse(init.body)) : await server.get();
      return { ok: true, status: 200, json: async () => answer } as Response;
    }));
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify([ITEM]));

    render(<Probe />);
    await waitFor(() => expect(localStorage.getItem(CART_VERSION_KEY)).toBe('2'));

    // The checkout page posts the customer's contact once the phone number is
    // valid. The server cart moves to version 3; the page still believes 2.
    await fetch('/api/cart', { method: 'POST', body: JSON.stringify({ action: 'contact' }) });

    act(() => { cartApi!.clear(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });

    expect(savedCart()).toEqual([]);
  });

  it('a slower answer from an earlier request does not bring the items back after the cart was cleared', async () => {
    let release: (value: unknown) => void = () => {};
    const slowAnswer = new Promise((resolve) => { release = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (_input: any, init?: any) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      if (body.action === 'quantity') return { ok: true, status: 200, json: () => slowAnswer.then(() => ({ ok: true, items: [{ ...ITEM, quantity: 2 }], currentVersion: 7 })) } as Response;
      if (body.action === 'clear') return { ok: true, status: 200, json: async () => ({ ok: true, items: [], currentVersion: 8 }) } as Response;
      return { ok: true, status: 200, json: async () => ({ ok: true, hasSession: false, items: [] }) } as Response;
    }));
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify([ITEM]));

    const earlier = syncCartToServer('quantity', { variantId: 'v1', quantity: 2 }); // sent first, answers last
    await clearCartEverywhere();
    expect(savedCart()).toEqual([]);

    release(undefined);
    await earlier;
    expect(savedCart()).toEqual([]);
  });

  it('the hook clears through the unconditional clear', () => {
    const hook = readFileSync('src/hooks/useLocalCart.ts', 'utf8');
    expect(hook).toMatch(/clear\(\)\s*\{[\s\S]*?clearCartEverywhere\(\)/);
  });
});
