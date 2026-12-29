// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { CATALOG_SORTS, sortProducts } from '../src/lib/catalog-sort';
import { applyCatalogView, bindCatalogView } from '../src/scripts/catalog-view';
import { photosForCollection } from '../src/data/storefront-photos';
import { FLAT_CATEGORY_FILTERS } from '../src/data/category-taxonomy';

const read = (path: string) => readFileSync(path, 'utf8');
const category = read('src/pages/categories/[slug].astro');
const collection = read('src/pages/collections/[slug].astro');
const listing = [
  'src/pages/categories/[slug].astro',
  'src/pages/collections/[slug].astro',
  'src/components/product/CollectionIntro.astro',
  'src/components/product/OtherCollections.astro',
  'src/components/product/PhotoCredit.astro',
];

describe('catalog sorting', () => {
  const items = [{ slug: 'a', pricePaisa: 300 }, { slug: 'b', pricePaisa: 100 }, { slug: 'c', pricePaisa: 200 }];

  it('sorts by price without changing the input', () => {
    expect(sortProducts(items, 'price_asc').map((i) => i.slug)).toEqual(['b', 'c', 'a']);
    expect(sortProducts(items, 'price_desc').map((i) => i.slug)).toEqual(['a', 'c', 'b']);
    expect(items.map((i) => i.slug)).toEqual(['a', 'b', 'c']);
  });

  it('keeps the catalog order for the default and for unknown values', () => {
    expect(sortProducts(items, 'newest').map((i) => i.slug)).toEqual(['a', 'b', 'c']);
    expect(sortProducts(items, 'whatever').map((i) => i.slug)).toEqual(['a', 'b', 'c']);
    expect(sortProducts(items, null).map((i) => i.slug)).toEqual(['a', 'b', 'c']);
  });

  it('offers the sort options in plain English', () => {
    expect(CATALOG_SORTS.map((option) => option.label)).toEqual(['Newest', 'Price: low to high', 'Price: high to low']);
  });
});

function mountCatalog() {
  document.body.innerHTML = `
    <nav>
      <a class="rail-link" data-rail-link data-rail-current href="/categories/pakistani-collection" aria-current="page">Pakistani Collection</a>
      <a class="rail-link" data-rail-link data-filter-link="bin-sayed" href="/categories/pakistani-collection?filter=bin-sayed">Bin Sayed</a>
      <a class="rail-link" data-rail-link data-filter-link="sadabahar" href="/categories/pakistani-collection?filter=sadabahar">Sadabahar</a>
    </nav>
    <p data-catalog-count>3 products</p>
    <p data-filter-note hidden><span data-filter-name></span> · <a href="/categories/pakistani-collection">Clear filter</a></p>
    <div data-filter-empty hidden>empty</div>
    <select id="sort-select">
      <option value="newest">Newest</option>
      <option value="price_asc">low</option>
      <option value="price_desc">high</option>
    </select>
    <div data-catalog-grid>
      <article data-featured-price-paisa="300" data-product-category="bin-sayed"><h3>A</h3></article>
      <article data-featured-price-paisa="100" data-product-category="sadabahar"><h3>B</h3></article>
      <article data-featured-price-paisa="200" data-product-category="bin-sayed"><h3>C</h3></article>
    </div>`;
}

const titles = () => [...document.querySelectorAll('[data-catalog-grid] article')].map((card) => card.querySelector('h3')?.textContent);
const visibleTitles = () => [...document.querySelectorAll('[data-catalog-grid] article')].filter((card) => !card.hidden).map((card) => card.querySelector('h3')?.textContent);

describe('catalog view (listing pages are prerendered, so filters and sorting run in the browser)', () => {
  beforeEach(() => {
    history.replaceState(null, '', '/categories/pakistani-collection');
    mountCatalog();
  });

  it('shows every card in catalog order when no filter or sort is requested', () => {
    const result = applyCatalogView(document, { filter: null, sort: null });
    expect(result).toEqual({ shown: 3, total: 3 });
    expect(visibleTitles()).toEqual(['A', 'B', 'C']);
    expect(document.querySelector('[data-filter-note]')?.hasAttribute('hidden')).toBe(true);
    expect(document.querySelector('[data-filter-empty]')?.hasAttribute('hidden')).toBe(true);
  });

  it('narrows the grid to the requested filter, names it and moves the active marker in the rail', () => {
    const result = applyCatalogView(document, { filter: 'bin-sayed', sort: null });
    expect(result).toEqual({ shown: 2, total: 3 });
    expect(visibleTitles()).toEqual(['A', 'C']);
    expect(document.querySelector('[data-catalog-count]')?.textContent).toBe('2 products');
    const note = document.querySelector<HTMLElement>('[data-filter-note]')!;
    expect(note.hasAttribute('hidden')).toBe(false);
    expect(note.querySelector('[data-filter-name]')?.textContent).toBe('Bin Sayed');
    expect(document.querySelector('[data-filter-empty]')?.hasAttribute('hidden')).toBe(true);
    expect(document.querySelector('a[href="/categories/pakistani-collection"]')?.hasAttribute('aria-current')).toBe(false);
    expect(document.querySelector('[data-filter-link="bin-sayed"]')?.getAttribute('aria-current')).toBe('page');
  });

  it('says so when the filter matches nothing, instead of showing the whole collection', () => {
    const result = applyCatalogView(document, { filter: 'nothing-here', sort: null });
    expect(result).toEqual({ shown: 0, total: 3 });
    expect(visibleTitles()).toEqual([]);
    expect(document.querySelector('[data-filter-empty]')?.hasAttribute('hidden')).toBe(false);
  });

  it('still names a filter in plain words when the rail no longer links to it (an old address)', () => {
    document.querySelector('[data-catalog-grid]')!.setAttribute('data-filter-names', JSON.stringify({ 'nothing-here': 'Nothing Here' }));
    applyCatalogView(document, { filter: 'nothing-here', sort: null });
    expect(document.querySelector('[data-filter-name]')?.textContent).toBe('Nothing Here');
    // The shopper is still inside the collection, so it stays marked in the rail.
    expect(document.querySelector('[data-rail-current]')?.getAttribute('aria-current')).toBe('page');
  });

  it('sorts by price in place and can return to the catalog order', () => {
    applyCatalogView(document, { filter: null, sort: 'price_asc' });
    expect(titles()).toEqual(['B', 'C', 'A']);
    applyCatalogView(document, { filter: null, sort: 'price_desc' });
    expect(titles()).toEqual(['A', 'C', 'B']);
    applyCatalogView(document, { filter: null, sort: 'newest' });
    expect(titles()).toEqual(['A', 'B', 'C']);
  });

  it('applies the view requested in the address, and keeps filter and sort in the address when sorting', () => {
    history.replaceState(null, '', '/categories/pakistani-collection?filter=bin-sayed');
    bindCatalogView();
    expect(visibleTitles()).toEqual(['A', 'C']);

    const select = document.querySelector<HTMLSelectElement>('#sort-select')!;
    select.value = 'price_asc';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(visibleTitles()).toEqual(['C', 'A']);
    expect(location.search).toBe('?filter=bin-sayed&sort=price_asc');
  });
});

describe('listing pages', () => {
  it('use only the page type scale and never tiny or uppercase text', () => {
    for (const file of listing) {
      const source = read(file);
      expect(source, file).not.toMatch(/uppercase/);
      expect(source, file).not.toMatch(/text-\[(?:[0-9]|1[0-2])px\]|\btext-xs\b|\btext-sm\b|\btext-2xl\b|\btext-4xl\b|\btext-5xl\b/);
    }
  });

  it('speak plain English to the customer and label the sort control', () => {
    expect(category).not.toMatch(/[\u0980-\u09F2\u09F4-\u09FF\u0964]/);
    expect(category).not.toMatch(/Sort:|Price: (Low|High)|Breadcrumb"/);
    expect(category).toContain('CATALOG_SORTS');
    expect(category).toMatch(/<label[^>]*for="sort-select"/);
    expect(category).toContain('Sort by');
  });

  it('the rail only offers sub-filters that have products, never a filter that can only come up empty', () => {
    const rail = read('src/components/shell/CategoryRail.astro');
    expect(rail).toContain('productsForCatalogCategory(activeSlug)');
    expect(rail).toContain('filed.has(item.slug)');
  });

  it('name the sub-categories from the same taxonomy as the rail, because the catalog snapshot carries none', () => {
    expect(category).toContain('FLAT_CATEGORY_FILTERS');
    expect(category).toContain('item.parent === category.slug');
    const names = Object.fromEntries(FLAT_CATEGORY_FILTERS.filter((item) => item.parent === 'pakistani-collection').map((item) => [item.slug, item.name]));
    expect(names['bin-sayed']).toBe('Bin Sayed');
  });

  it('keep the search-engine breadcrumb but drop the line above the page title', () => {
    expect(category).not.toContain('aria-label="Breadcrumb"');
    expect(category).toContain('BreadcrumbList');
  });

  it('render the whole collection once and let the browser filter and sort it', () => {
    expect(category).toContain('export const prerender = true');
    expect(category).toContain('data-catalog-grid');
    expect(category).toContain('data-product-category={product.subcategorySlug}');
    expect(category).toContain('data-filter-note');
    expect(category).toContain('data-filter-empty');
    expect(category).toContain('data-filter-names=');
    expect(category).not.toMatch(/searchParams\.get\("filter"\)\s*\|\|/);
  });

  it('say when a collection has no products and show the other collections instead of an empty grid', () => {
    expect(category).toContain('No products in this collection yet');
    expect(category).toContain('<OtherCollections');
    expect(category).toContain('href: "/#collections"');
    expect(read('src/components/product/OtherCollections.astro')).toContain('data-reveal-group');
  });

  it('keep a space between a sentence and the link inside it (Astro drops a line break there)', () => {
    expect(category).toMatch(/yet. <a /);
    expect(category).toMatch(/<span data-filter-name><\/span> · <a /);
  });

  it('give the page a title at display size with a sentence that says what it is, and an action on the first screen', () => {
    const intro = read('src/components/product/CollectionIntro.astro');
    expect(intro).toContain('text-[clamp(');
    expect(intro).toContain('rounded-lg bg-[var(--primary)]');
    expect(category).toMatch(/lead=\{[\s\S]*?Order online/);
    expect(collection).toContain('album');
  });

  it('bring the footer and install prompt in with a gentle rise so short pages still move', () => {
    const footer = read('src/components/shell/Footer.astro');
    expect((footer.match(/data-reveal/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect(read('src/layouts/RootLayout.astro')).toMatch(/id="pwa-install-hint"[\s\S]{0,400}data-reveal/);
  });

  it('reveal their cards in sequence', () => {
    expect(category).toContain('data-reveal-group');
    expect(collection).toContain('data-reveal-group');
  });

  it('the collection page shares the listing intro and shows every product in the collection', () => {
    expect(collection).not.toContain('slice(0, 8)');
    expect(collection).toContain('<CollectionIntro');
    expect(collection).toContain('activeCategory={collection.slug}');
    expect(collection).toContain('rel="canonical"');
    expect(collection).toContain('/categories/${collection.slug}');
  });

  it('never repeat a photo on one page: cards use the first photo, the intro uses the rest', () => {
    expect(read('src/components/product/CollectionIntro.astro')).toContain('.slice(1, 4)');
  });

  it('carry the photo credit at the foot of the page', () => {
    expect(read('src/components/product/CollectionIntro.astro')).not.toContain('<figcaption');
    expect(category).toContain('<PhotoCredit');
    expect(collection).toContain('<PhotoCredit');
    expect(read('src/pages/index.astro')).toContain('<PhotoCredit');
  });
});

describe('collection photos', () => {
  it('give every photo-backed collection enough photos to fill a listing page, each from its own Facebook album', () => {
    for (const slug of ['pakistani-collection', 'indian-collection', 'zb-stitch', 'jewelry']) {
      const photos = photosForCollection(slug);
      expect(photos.length, slug).toBeGreaterThanOrEqual(4);
      for (const photo of photos) expect(photo.album, photo.src).toBeTruthy();
    }
    expect(photosForCollection('bags')).toEqual([]);
  });
});
