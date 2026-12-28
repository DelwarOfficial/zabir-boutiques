// @vitest-environment happy-dom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Search } from '../src/islands/Search';

it('renders the search icon without React DOM property warnings', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    render(<Search />);
    expect(screen.getByRole('searchbox').getAttribute('aria-label') ?? screen.getByText('Search products').textContent).toBe('Search products');
    expect(error).not.toHaveBeenCalled();
  } finally {
    cleanup();
    error.mockRestore();
  }
});
