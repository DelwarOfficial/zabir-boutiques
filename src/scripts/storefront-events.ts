/**
 * Storefront shell events (RT-11/RT-10): Header menu/cart buttons and
 * ProductCard quick-add previously used inline onclick/onchange handlers,
 * which a strict CSP blocks (hash-source cannot cover them reliably).
 * External bundled script keeps behaviour identical under CSP.
 *
 * Quick-add buttons carry their payload as JSON in data-add-to-cart.
 */

function showPhotoFallback(image: HTMLImageElement): void {
  const fallback = image.closest('[data-product-media]')?.querySelector('[data-media-fallback]');
  if (!fallback) return;
  (image.closest('picture') ?? image).remove();
  fallback.classList.replace('hidden', 'grid');
}

document.addEventListener('error', (event) => {
  if (event.target instanceof HTMLImageElement) showPhotoFallback(event.target);
}, true);

function bindShellEvents(): void {
  for (const image of document.querySelectorAll<HTMLImageElement>('[data-product-media] img')) {
    if (image.complete && !image.naturalWidth) showPhotoFallback(image);
  }

  document.getElementById('header-menu-btn')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('zb-menu-open'));
  });
  document.getElementById('header-cart-btn')?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('zb-cart-open'));
  });

  // ProductCard quick-add (delegated — cards re-render on category pages).
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-add-to-cart]') : null;
    if (!target) return;
    const payload = target.dataset.addToCart;
    if (!payload) return;
    try {
      const item = JSON.parse(payload) as Parameters<NonNullable<typeof window.addItemToLocalCart>>[0];
      window.addItemToLocalCart?.(item);
    } catch {
      // Malformed payload: ignore rather than break the click.
    }
  });

  // Categories sort select (navigates with the chosen sort param).
  document.getElementById('sort-select')?.addEventListener('change', (event) => {
    const value = (event.target as HTMLSelectElement).value;
    const url = new URL(location.href);
    url.searchParams.set('sort', value);
    location.href = url.toString();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bindShellEvents);
} else {
  bindShellEvents();
}
