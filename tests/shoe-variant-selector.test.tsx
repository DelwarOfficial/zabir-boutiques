// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { VariantSelector } from '../src/islands/VariantSelector';

const options = [
  { id: 'black-36', size: '36', color: 'Black', pricePaisa: 200000, availableQuantity: 2 },
  { id: 'black-37', size: '37', color: 'Black', pricePaisa: 200000, availableQuantity: 0 },
  { id: 'tan-37', size: '37', color: 'Tan', pricePaisa: 210000, availableQuantity: 1 },
];
const base = {
  productId: 'shoe', baseVariantId: 'black-36', baseVariantLabel: '36 / Black',
  basePricePaisa: 200000, baseAvailableQuantity: 2, requireSelection: true,
};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount(variants = options) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ variants }) });
  vi.stubGlobal('fetch', fetchMock);
  const changes: any[] = [];
  const listener = (event: Event) => changes.push((event as CustomEvent).detail);
  window.addEventListener('zb-variant-changed', listener);
  const view = render(<VariantSelector {...base} />);
  return { changes, fetchMock, close: () => { view.unmount(); window.removeEventListener('zb-variant-changed', listener); } };
}

describe('explicit shoe size selection', () => {
  it('starts unselected, then emits the exact size/colour variant only after a click', async () => {
    const { changes, close } = mount();
    await screen.findByRole('button', { name: 'Tan' });
    expect(changes.at(-1)?.variantId).toBe('');
    fireEvent.click(screen.getByRole('button', { name: '36' }));
    await waitFor(() => expect(changes.at(-1)).toMatchObject({ variantId: 'black-36', variantLabel: '36 / Black', availableQuantity: 2 }));
    close();
  });

  it('invalidates the selection when colour changes and never falls back to a different size', async () => {
    const { changes, close } = mount();
    await screen.findByRole('button', { name: 'Tan' });
    fireEvent.click(screen.getByRole('button', { name: '36' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tan' }));
    await waitFor(() => expect(changes.at(-1)?.variantId).toBe(''));
    expect((screen.getByRole('button', { name: '36' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '37' }));
    expect(changes.at(-1)).toMatchObject({ variantId: 'tan-37', variantLabel: '37 / Tan' });
    close();
  });

  it('requires selection even for a single variant', async () => {
    const { changes, close } = mount([options[0]]);
    await screen.findByRole('button', { name: '36' });
    expect(changes.at(-1)?.variantId).toBe('');
    fireEvent.click(screen.getByRole('button', { name: '36' }));
    expect(changes.at(-1)?.variantId).toBe('black-36');
    close();
  });

  it('disables an out-of-stock size', async () => {
    const { close } = mount();
    await screen.findByRole('button', { name: '37' });
    expect((screen.getByRole('button', { name: '37' }) as HTMLButtonElement).disabled).toBe(true);
    close();
  });
  it('does not enable snapshot stock if loading current sizes fails', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    const view = render(<VariantSelector {...base} />);
    await screen.findByText(/Sizes could not be loaded/);
    expect((screen.getByRole('button', { name: '36' }) as HTMLButtonElement).disabled).toBe(true);
    view.unmount();
  });
});
