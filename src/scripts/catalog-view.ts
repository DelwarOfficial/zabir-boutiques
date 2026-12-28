/**
 * Catalog view for prerendered listing pages.
 *
 * Category pages are static HTML, so `?filter=` and `?sort=` links used to
 * return the same unfiltered list in production. This script applies the view
 * requested in the address to the rendered cards: it narrows the grid to a
 * sub-category, sorts by price, updates the count, and marks the active rail
 * link. Without script the page simply shows the whole collection.
 */

import { sortProducts } from '../lib/catalog-sort';

export type CatalogView = { filter: string | null; sort: string | null };

function cardPrice(card: HTMLElement): number {
  return Number(card.dataset.featuredPricePaisa);
}

/** Apply a view to the page. Returns how many cards are shown and how many exist. */
export function applyCatalogView(root: ParentNode, view: CatalogView): { shown: number; total: number } {
  const grid = root.querySelector('[data-catalog-grid]') as HTMLElement | null;
  if (!grid) return { shown: 0, total: 0 };

  const cards = [...grid.querySelectorAll<HTMLElement>('article[data-featured-price-paisa]')];
  // Remember the catalog order once, so "newest" can always bring it back.
  cards.forEach((card, index) => {
    if (card.dataset.catalogOrder === undefined) card.dataset.catalogOrder = String(index);
  });

  const inCatalogOrder = [...cards].sort((a, b) => Number(a.dataset.catalogOrder) - Number(b.dataset.catalogOrder));
  const ordered = sortProducts(
    inCatalogOrder.map((card) => ({ card, pricePaisa: cardPrice(card) })),
    view.sort,
  ).map((entry) => entry.card);

  const filtering = view.filter !== null;
  for (const card of ordered) {
    card.hidden = filtering && card.dataset.productCategory !== view.filter;
    grid.appendChild(card);
  }
  const shown = ordered.filter((card) => !card.hidden).length;

  const count = root.querySelector<HTMLElement>('[data-catalog-count]');
  if (count) count.textContent = `${shown} ${shown === 1 ? 'product' : 'products'}`;

  const filterLink = filtering
    ? [...root.querySelectorAll<HTMLElement>('[data-filter-link]')].find((link) => link.dataset.filterLink === view.filter)
    : undefined;

  const note = root.querySelector<HTMLElement>('[data-filter-note]');
  if (note) {
    note.hidden = !filtering;
    const name = note.querySelector<HTMLElement>('[data-filter-name]');
    // The rail names a filter it links to. The page also lists every sub-category
    // name, so an old address still reads in plain words when the rail has
    // dropped a filter that has nothing under it.
    const names = JSON.parse(grid.dataset.filterNames ?? '{}') as Record<string, string>;
    if (name) name.textContent = filterLink?.textContent?.trim() ?? names[view.filter ?? ''] ?? view.filter ?? '';
  }

  const empty = root.querySelector<HTMLElement>('[data-filter-empty]');
  if (empty) empty.hidden = !(filtering && shown === 0);

  for (const link of root.querySelectorAll<HTMLElement>('[data-rail-link]')) link.removeAttribute('aria-current');
  // A sub-filter the rail still offers takes the marker; otherwise the collection keeps it.
  const active = filterLink ?? root.querySelector<HTMLElement>('[data-rail-current]');
  active?.setAttribute('aria-current', 'page');

  return { shown, total: cards.length };
}

/** Read the view from the address once, then keep the sort select in step with it. */
export function bindCatalogView(doc: Document = document): void {
  const search = () => new URLSearchParams(doc.defaultView?.location.search ?? '');
  const view: CatalogView = { filter: search().get('filter'), sort: search().get('sort') };
  applyCatalogView(doc, view);

  const select = doc.querySelector('#sort-select') as HTMLSelectElement | null;
  if (!select) return;
  if (view.sort) select.value = view.sort;

  select.addEventListener('change', () => {
    applyCatalogView(doc, { ...view, sort: select.value });
    const params = search();
    if (select.value === 'newest') params.delete('sort');
    else params.set('sort', select.value);
    const query = params.toString();
    doc.defaultView?.history.replaceState(null, '', `${doc.defaultView.location.pathname}${query ? `?${query}` : ''}`);
  });
}
