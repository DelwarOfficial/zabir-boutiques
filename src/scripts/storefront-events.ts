/**
 * Storefront shell events (RT-11/RT-10): Header menu/cart buttons and
 * ProductCard quick-add previously used inline onclick/onchange handlers,
 * which a strict CSP blocks (hash-source cannot cover them reliably).
 * External bundled script keeps behaviour identical under CSP.
 *
 * Quick-add buttons carry their payload as JSON in data-add-to-cart.
 */

import { deliveryNote, whatsappHref, type DeliveryZone } from '../lib/public-settings';
import { bindRevealMotion } from './reveal';
import { bindCatalogView } from './catalog-view';
import { bindProductView } from './product-view';

function showPhotoFallback(image: HTMLImageElement): void {
  const fallback = image.closest('[data-product-media]')?.querySelector('[data-media-fallback]');
  if (!fallback) return;
  (image.closest('picture') ?? image).remove();
  fallback.classList.replace('hidden', 'grid');
}

document.addEventListener('error', (event) => {
  if (event.target instanceof HTMLImageElement) showPhotoFallback(event.target);
}, true);

/**
 * Prerendered pages render the shared defaults; this replaces them with the
 * live values, so contact details and delivery charges never drift from the
 * database. On any failure the server-rendered text stays as it is.
 */
async function hydrateStoreDetails(): Promise<void> {
  const whatsappLinks = document.querySelectorAll<HTMLAnchorElement>('[data-store-whatsapp]');
  const addressNodes = document.querySelectorAll<HTMLElement>('[data-store-address]');
  const notes = document.querySelectorAll<HTMLElement>('[data-delivery-note]');
  const phoneLinks = document.querySelectorAll<HTMLAnchorElement>('[data-store-phone]');

  try {
    const response = await fetch('/api/public/settings');
    if (!response.ok) return;
    const data = (await response.json()) as { ok?: boolean; settings?: Record<string, unknown> };
    if (!data.ok || !data.settings) return;

    const settings: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(data.settings)) {
      settings[key] = typeof value === 'string' ? value : undefined;
    }

    // Islands that show a delivery estimate (the cart drawer) take the same
    // values from here instead of fetching again.
    const w = window as unknown as { __zbSettings?: Record<string, string | undefined> };
    w.__zbSettings = settings;
    window.dispatchEvent(new CustomEvent('zb-settings', { detail: settings }));

    const href = whatsappHref(settings['store.social_whatsapp']);
    if (href) for (const link of whatsappLinks) link.href = href;

    const address = settings['store.address']?.trim();
    if (address) for (const node of addressNodes) node.textContent = address;

    // Only digits and a leading plus ever reach a tel: link.
    const phone = settings['store.phone']?.trim();
    const digits = phone?.replace(/[^\d+]/g, '');
    if (phone && digits) {
      for (const link of phoneLinks) {
        link.href = `tel:${digits}`;
        link.textContent = phone;
      }
    }

    for (const note of notes) {
      const zone = note.dataset.deliveryNote as DeliveryZone | undefined;
      if (zone === 'inside' || zone === 'outside') note.textContent = deliveryNote(settings, zone);
    }
    // When both zones say the same thing, say it once (as the page was rendered).
    for (const group of document.querySelectorAll<HTMLElement>('[data-delivery-notes]')) {
      const [inside, outside] = group.querySelectorAll<HTMLElement>('[data-delivery-note]');
      const extra = group.querySelector<HTMLElement>('[data-delivery-note-extra]');
      if (extra && inside && outside) extra.hidden = inside.textContent === outside.textContent;
    }
  } catch {
    // Keep the server-rendered defaults.
  }
}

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
  bindRevealMotion();

  // ProductCard quick-add (delegated — cards re-render on category pages).
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-add-to-cart]') : null;
    if (!target) return;
    if (target instanceof HTMLButtonElement && target.disabled) return;
    const payload = target.dataset.addToCart;
    if (!payload) return;
    try {
      const item = JSON.parse(payload) as Parameters<NonNullable<typeof window.addItemToLocalCart>>[0];
      if (!item.variantId) return;
      window.addItemToLocalCart?.(item);
    } catch {
      // Malformed payload: ignore rather than break the click.
    }
  });

  // Listing pages are prerendered: filter and sort are applied in the browser.
  bindCatalogView();
  // The product page follows the chosen variant without a reload.
  bindProductView();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bindShellEvents);
} else {
  bindShellEvents();
}

void hydrateStoreDetails();
