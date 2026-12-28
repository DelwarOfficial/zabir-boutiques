// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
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
});
