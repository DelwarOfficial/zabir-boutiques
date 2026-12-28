// @vitest-environment happy-dom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Search } from '../src/islands/Search';

it('renders the search icon without React DOM property warnings', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    render(<Search />);
    // An autocomplete input is a combobox; its name must still be announced.
    expect(screen.getByRole('combobox').getAttribute('aria-label')).toBe('Search products');
    expect(error).not.toHaveBeenCalled();
  } finally {
    cleanup();
    error.mockRestore();
  }
});
