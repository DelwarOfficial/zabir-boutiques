// @vitest-environment happy-dom
import { describe, expect, it, beforeEach, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import '@/scripts/toast';

const container = () => document.getElementById('toast-container') as HTMLElement;
const lastToast = () => container().querySelector(':scope > div') as HTMLElement;
const iconClass = (toast: HTMLElement) => (toast.querySelector('svg') as unknown as SVGSVGElement).getAttribute('class') ?? '';

describe('the toast', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="toast-container" role="status" aria-live="polite"></div>';
  });

  it('shows the message as text, so a product name with markup in it stays markup on screen', () => {
    window.showToast('Added <b>bold</b> to cart!', 'success');
    const toast = lastToast();
    expect(toast.querySelector('b')).toBeNull();
    expect(toast.textContent).toContain('Added <b>bold</b> to cart!');
  });

  it("is drawn in the shop's own colours and at its smallest type size, not in framework defaults", () => {
    window.showToast('Added to cart', 'success');
    const toast = lastToast();
    expect(toast.className).toContain('text-[13px]');
    expect(toast.className).toContain('bg-[var(--surface)]');
    expect(toast.className).toContain('text-[var(--ink)]');
    expect(toast.className).not.toMatch(/dark:|text-white|backdrop-blur|text-xs/);
    expect(iconClass(toast)).toContain('text-[var(--success)]');
  });

  it('uses the danger colour for an error and the brand colour for information', () => {
    window.showToast('Could not place the order', 'error');
    expect(iconClass(lastToast())).toContain('text-[var(--danger)]');
    container().innerHTML = '';
    window.showToast('Saved', 'info');
    expect(iconClass(lastToast())).toContain('text-[var(--brand)]');
  });

  it('can be dismissed from the keyboard, and goes away when it is', () => {
    vi.useFakeTimers();
    try {
      window.showToast('Added to cart', 'success');
      const dismiss = lastToast().querySelector('button') as HTMLButtonElement;
      expect(dismiss).toHaveAttribute('aria-label', 'Dismiss toast');
      expect(dismiss.className).toMatch(/focus-visible:ring-2/);
      expect(dismiss.className).not.toContain('focus-visible:outline-none');
      dismiss.click();
      vi.advanceTimersByTime(350);
      expect(container().querySelector(':scope > div')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
