import { describe, expect, it } from 'vitest';
import { STORE_TAXONOMY } from '../src/data/category-taxonomy';
import { CATALOG_CATEGORIES, productsForCatalogCategory } from '../src/data/catalog';
import { SHOE_SIZE_HEADERS, SHOE_SIZE_ROWS } from '../src/data/shoe-size-guide';
import { shoesAfterBags } from '../src/data/category-taxonomy';

describe('Shoes category rollout', () => {
  it('places an empty Shoes category immediately after Bags in taxonomy and existing snapshots', () => {
    for (const categories of [STORE_TAXONOMY, CATALOG_CATEGORIES]) {
      const bags = categories.findIndex(category => category.slug === 'bags');
      expect(categories[bags + 1]?.slug).toBe('shoes');
      expect(categories.filter(category => category.slug === 'shoes')).toHaveLength(1);
    }
    expect(productsForCatalogCategory('shoes')).toEqual([]);
  });
  it('retains exact reference labels and inch measurements', () => {
    expect(SHOE_SIZE_HEADERS).toEqual(['Shoe Mart', 'Bata', 'Apex', 'Foot length (inches)']);
    expect(SHOE_SIZE_ROWS).toEqual([
      ['36', '2', '36', '8.7'], ['37', '3', '37', '9'], ['38', '4', '38', '9.2'],
      ['39', '5', '39', '9.5'], ['40', '6', '40', '9.8'], ['41', '7', '41', '10'],
    ]);
  });
  it('keeps merchant category data intact when moving Shoes after Bags', () => {
    const input = [{ slug: 'shoes', id: 'merchant-id' }, { slug: 'jewelry', id: 'j' }, { slug: 'bags', id: 'b' }, { slug: 'other', id: 'o' }];
    expect(shoesAfterBags(input).map(category => category.id)).toEqual(['j', 'b', 'merchant-id', 'o']);
    expect(input[0].slug).toBe('shoes');
  });
});
