// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { CartImage } from '../src/islands/CartImage';

// The cart's <img> has alt="": the title sits beside it, so it is decorative and
// has no ARIA role. Find the element itself.
const picture = (container: HTMLElement) => container.querySelector('img');

describe('a cart line shows a photo, never a storage key', () => {
  it('uses the collection photo that stands in for a product without one of its own', () => {
    const { container } = render(<CartImage src="products/b2000000-0000-4000-8000-000000000001/main.jpg" title="Bin Sayed Three-Piece" />);
    expect(picture(container)).toHaveAttribute('src', '/assets/demo/fb-826513548006818.jpg');
  });

  it('builds the image address for a photo kept in storage, instead of using the key as the address', () => {
    const { container } = render(<CartImage src="products/new-product/main.jpg" title="New product" />);
    expect(picture(container)).toHaveAttribute('src', expect.stringMatching(/^https:\/\/cdn\.zabirboutiques\.com\/cdn-cgi\/image\/.+\/products\/new-product\/main\.jpg$/));
  });

  it('leaves a photo that is already an address alone', () => {
    const { container } = render(<CartImage src="/assets/demo/fb-826513548006818.jpg" title="Kurti" />);
    expect(picture(container)).toHaveAttribute('src', '/assets/demo/fb-826513548006818.jpg');
  });

  it('says so in words when the photo does not load', () => {
    const { container } = render(<CartImage src="https://cdn.example.com/missing.jpg" title="Kurti" />);
    fireEvent.error(picture(container)!);
    expect(screen.getByRole('img', { name: 'Kurti: No photo' })).toBeInTheDocument();
  });
});
