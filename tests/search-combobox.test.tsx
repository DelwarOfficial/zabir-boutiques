// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { render, screen, act, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Search } from '../src/islands/Search';

const results = {
  ok: true,
  json: async () => ({
    products: [
      { id: '1', title: 'Bin Sayed Three-Piece', slug: 'bin-sayed', imageUrl: '/x.jpg', pricePaisa: 499900, variantLabel: 'M' },
    ],
  }),
};

describe('search autocomplete', () => {
  it('announces open results to assistive tech and tracks the highlighted option', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => results));
    vi.useFakeTimers();
    try {
      render(<Search />);

      const input = screen.getByRole('combobox', { name: /search products/i });
      expect(input).toHaveAttribute('aria-expanded', 'false');

      fireEvent.change(input, { target: { value: 'bin' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });

      expect(input).toHaveAttribute('aria-expanded', 'true');
      expect(input).toHaveAttribute('aria-controls', 'search-listbox');
      expect(screen.getByRole('option', { name: /Bin Sayed Three-Piece/ })).toBeInTheDocument();

      fireEvent.keyDown(input, { key: 'ArrowDown' });
      expect(input).toHaveAttribute('aria-activedescendant', 'search-option-0');
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('names its job in a placeholder short enough to be read whole on a tablet', () => {
    // The bar gives the field about 170px between 768 and 1023px; the old 34-character hint was cut to "Search collect".
    render(<Search />);
    const input = screen.getByRole('combobox', { name: /search products/i });
    expect(input.getAttribute('placeholder')).toBe('Search products');
  });

  it('gets room in the bar: the tagline and the call words step aside where the field was squeezed to 50px', () => {
    // Between 768px and 1399px one row holds the brand, the collections, the field and three actions.
    // The field was left 51px of text room at 768 and 61px at 1024. One show rule per width, never a
    // hide rule next to a show rule: when both match, the sheet's order decides, and it decided wrong.
    const header = readFileSync('src/components/shell/Header.astro', 'utf8');
    expect(header).toMatch(/id="header-tagline"\s+class="[^"]*\bsm:max-md:block min-\[1400px\]:block"/);
    expect(header).toMatch(/<span class="hidden sm:max-md:inline min-\[1400px\]:inline">Call us<\/span>/);
  });
});
