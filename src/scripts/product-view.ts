/**
 * Product page variant view.
 *
 * The page is prerendered with the base variant, so its two add-to-cart
 * buttons and two buy links are ready before any script runs. When the
 * VariantSelector island picks another real variant it announces it on
 * `zb-variant-changed`; this moves the price, the size, the stock words, both
 * buttons and both links to that variant in place, without a reload.
 */

import { formatPaisa, type Paisa } from '../lib/money';
import { IN_STOCK, stockLabel } from '../lib/stock-text';

export type VariantChange = {
  productId: string;
  variantId: string;
  variantLabel: string;
  availableQuantity: number;
  pricePaisa: number;
};

type CartPayload = {
  variantId: string;
  variantLabel: string;
  unitPricePaisa: number;
  availableQuantity: number;
};

/** Move one add-to-cart payload to the variant; the title and image stay as rendered. */
function moveToVariant(button: HTMLElement, change: VariantChange): void {
  const raw = button.dataset.addToCart;
  if (!raw) return;
  try {
    const payload = JSON.parse(raw) as CartPayload;
    payload.variantId = change.variantId;
    payload.variantLabel = change.variantLabel;
    payload.unitPricePaisa = change.pricePaisa;
    payload.availableQuantity = change.availableQuantity;
    button.dataset.addToCart = JSON.stringify(payload);
  } catch {
    // Malformed payload: leave it; the click handler ignores it too.
  }
}

export function applyVariant(root: Element | Document, change: VariantChange): void {
  const needsSelection = !change.variantId;
  const soldOut = needsSelection || change.availableQuantity <= 0;

  let price: string | null = null;
  try {
    price = formatPaisa(change.pricePaisa as Paisa);
  } catch {
    // Not a paisa amount: keep the price that is shown.
  }
  if (price) for (const node of root.querySelectorAll<HTMLElement>('[data-pdp-price]')) node.textContent = price;

  for (const node of root.querySelectorAll<HTMLElement>('[data-pdp-variant]')) node.textContent = change.variantLabel;
  for (const node of root.querySelectorAll<HTMLElement>('[data-pdp-stock]')) node.textContent = needsSelection ? 'Choose a size' : stockLabel(change.availableQuantity, IN_STOCK);

  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-add-to-cart]')) {
    moveToVariant(button, change);
    button.disabled = soldOut;
    const label = button.querySelector<HTMLElement>('[data-add-label]');
    if (label) {
      if (label.dataset.rest === undefined) label.dataset.rest = label.textContent ?? '';
      label.textContent = needsSelection ? 'Choose a size' : soldOut ? stockLabel(0) : label.dataset.rest;
    }
  }

  for (const link of root.querySelectorAll<HTMLAnchorElement>('[data-pdp-buy]')) {
    if (link.dataset.buyPath === undefined) link.dataset.buyPath = new URL(link.href).pathname;
    if (soldOut) {
      link.removeAttribute('href');
      link.setAttribute('aria-disabled', 'true');
    } else {
      link.setAttribute('href', `${link.dataset.buyPath}?variantId=${encodeURIComponent(change.variantId)}`);
      link.removeAttribute('aria-disabled');
    }
  }
}

/** Listen for the product's own variant changes. A page without a product is left alone. */
export function bindProductView(doc: Document = document): void {
  const view = doc.querySelector<HTMLElement>('[data-product-view]');
  if (!view) return;
  const productId = view.dataset.productId;

  doc.defaultView?.addEventListener('zb-variant-changed', (event) => {
    const detail = (event as CustomEvent<VariantChange>).detail;
    if (!detail || detail.productId !== productId) return;
    // The phone's purchase bar sits outside the article, so the whole page is moved.
    applyVariant(doc, detail);
  });
}
