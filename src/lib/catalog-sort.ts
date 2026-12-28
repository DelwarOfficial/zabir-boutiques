/**
 * Sorting for catalog listings.
 *
 * Listing pages are prerendered, so sorting happens in the browser over the
 * rendered cards (src/scripts/catalog-view.ts). This module is the single
 * definition of the order options and their Bangla labels.
 */

export type CatalogSort = 'newest' | 'price_asc' | 'price_desc';

export const CATALOG_SORTS: ReadonlyArray<{ value: CatalogSort; label: string }> = [
  { value: 'newest', label: 'নতুন' },
  { value: 'price_asc', label: 'দাম: কম থেকে বেশি' },
  { value: 'price_desc', label: 'দাম: বেশি থেকে কম' },
];

/** Return a new array in the requested order; the default and unknown values keep catalog order. */
export function sortProducts<T extends { pricePaisa: number }>(products: readonly T[], sortBy: string | null | undefined): T[] {
  const sorted = [...products];
  if (sortBy === 'price_asc') {
    sorted.sort((a, b) => a.pricePaisa - b.pricePaisa);
  } else if (sortBy === 'price_desc') {
    sorted.sort((a, b) => b.pricePaisa - a.pricePaisa);
  }
  return sorted;
}

/** Comparator over anything carrying a paisa price, for callers that sort DOM data. */
export function comparePrice(mode: string | null | undefined): (a: { pricePaisa: number }, b: { pricePaisa: number }) => number {
  if (mode === 'price_asc') return (a, b) => a.pricePaisa - b.pricePaisa;
  if (mode === 'price_desc') return (a, b) => b.pricePaisa - a.pricePaisa;
  return () => 0;
}
