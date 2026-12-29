// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Search } from '../src/islands/Search';
import { ProductGallery } from '../src/islands/ProductGallery';

const read = (path: string) => readFileSync(path, 'utf8');

describe('mobile geometry: 16px gutters and sticky compact header', () => {
  it('uses 16px page gutters below md and keeps the desktop gutters', () => {
    for (const file of [
      'src/layouts/RootLayout.astro',
      'src/components/shell/Header.astro',
      'src/components/shell/CategoryRail.astro',
      'src/components/shell/Footer.astro',
    ]) {
      const source = read(file);
      expect(source, file).toContain('px-4');
      expect(source, file).toContain('md:px-8');
      expect(source, file).toContain('lg:px-12');
      expect(source, file).not.toContain('px-5');
    }
  });

  it('sticks only the compact header bar on mobile and collapses search once scrolled', () => {
    const header = read('src/components/shell/Header.astro');
    expect(header).toContain('id="sticky-header-bar"');
    expect(header).toContain('sticky top-0 z-40');
    expect(header).toContain('md:static');
    expect(header).toContain('data-compact');
    expect(header).toContain('scrollY');
    const global = read('src/styles/global.css');
    expect(global).toContain('#sticky-header-bar[data-compact="true"] #header-search');
    expect(global).toContain('@media (max-width: 767px)');
  });

  it('shows the monogram on phones and moves the theme control into the menu drawer', () => {
    const header = read('src/components/shell/Header.astro');
    expect(header).toContain('BrandLogo class="h-9 w-auto shrink-0"');
    expect(header).not.toContain('hidden h-10 w-auto shrink-0 sm:block');
    expect(header).toContain('id="theme-toggle-btn"');
    expect(header).toMatch(/class="tap-44 hidden[^"]*sm:grid"/);
    const menu = read('src/islands/MobileMenu.tsx');
    expect(menu).toContain('zb-theme');
    expect(menu).toContain('data-theme');
  });
});

describe('mobile homepage', () => {
  const home = read('src/pages/index.astro');

  it('caps the mobile hero height so shopping starts sooner', () => {
    expect(home).toContain('h-[300px]');
    expect(home).toContain('sm:h-[360px]');
    expect(home).toContain('md:h-[500px]');
    expect(home).not.toContain('h-[420px]');
  });

  it('makes collections a snap-scroll row on phones, Bags included as a tile', () => {
    expect(home).toContain('overflow-x-auto');
    expect(home).toContain('snap-x');
    expect(home).toContain('basis-[46%]');
    // Bags has no photo: a tile on phones, the plain text link on larger screens.
    expect(home).toContain('See all {name}');
    expect(home).toContain('md:inline-flex');
    expect(home).toContain('md:grid-cols-4');
  });

  it('uses tighter mobile section spacing and heading sizes', () => {
    expect(home).toContain('py-8 md:py-14');
    expect(home).toContain('text-2xl font-bold tracking-tight text-[var(--ink)] md:text-4xl');
  });

  it('sets product names at 15px on phones', () => {
    const card = read('src/components/product/ProductCard.astro');
    expect(card).toContain('text-[15px]');
    expect(card).toContain('md:text-base');
  });
});

describe('mobile listing and product detail', () => {
  it('offers subcategory filter chips on phones on the category page', () => {
    const page = read('src/pages/categories/[slug].astro');
    expect(page).toContain('md:hidden');
    expect(page).toContain('data-filter-link={item.slug}');
    expect(page).toContain('data-rail-link');
  });

  it('shows the gallery position as a live counter', () => {
    render(<ProductGallery imageUrls={['/a.jpg', '/b.jpg', '/c.jpg']} title="Kurta" />);
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    expect(screen.getByText('1 / 3')).toHaveAttribute('aria-live', 'polite');
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
  });
});

describe('mobile search', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('says so when nothing matches, and offers clear', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ products: [] }) })));
    vi.useFakeTimers();
    render(<Search />);
    const input = screen.getByRole('combobox', { name: /search products/i });
    fireEvent.change(input, { target: { value: 'zzzz' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(screen.getByText(/No products found/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(input).toHaveValue('');
  });
});
