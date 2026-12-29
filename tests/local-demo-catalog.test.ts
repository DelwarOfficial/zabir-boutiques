import { describe, expect, it } from 'vitest';
import { FACEBOOK_ALBUM_PRODUCTS } from '../src/data/facebook-demo-products';
import { LOCAL_DEMO_PRODUCTS, localDemoDescription, localDemoImageKey, localDemoProductId, localDemoSku } from '../src/data/local-demo-catalog';
import { collectionPhotoForSeed, photosForCollection } from '../src/data/storefront-photos';

const COLLECTIONS = ['pakistani-collection', 'indian-collection', 'zb-stitch', 'jewelry'] as const;

// The photo each collection's first (seeded) product already shows.
const SEEDED_PHOTO: Record<(typeof COLLECTIONS)[number], string> = {
  'pakistani-collection': '826513548006818',
  'indian-collection': '556413583335424',
  'zb-stitch': '1048662540777190',
  jewelry: '815254669132706',
};

describe('the local demo catalog', () => {
  it('adds four products to each of four collections, which with each seeded product makes five; Bags, which has no photos, gets none', () => {
    expect(LOCAL_DEMO_PRODUCTS).toHaveLength(16);
    for (const slug of COLLECTIONS) {
      expect(LOCAL_DEMO_PRODUCTS.filter((product) => product.collection === slug), slug).toHaveLength(4);
    }
    expect(photosForCollection('bags')).toEqual([]);
  });

  it('has ids, slugs and SKUs of its own that no seeded product uses', () => {
    expect(new Set(LOCAL_DEMO_PRODUCTS.map((product) => localDemoProductId(product))).size).toBe(16);
    expect(new Set(LOCAL_DEMO_PRODUCTS.map((product) => product.slug)).size).toBe(16);
    expect(new Set(LOCAL_DEMO_PRODUCTS.map((product) => localDemoSku(product))).size).toBe(16);
    for (const product of LOCAL_DEMO_PRODUCTS) {
      expect(localDemoProductId(product)).toMatch(/^b2000000-0000-4000-8000-00000000\d{4}$/);
      expect(localDemoProductId(product).endsWith('000000000001')).toBe(false);
      expect(product.slug).toMatch(/^demo-[a-z0-9-]+$/);
    }
  });

  it('gives the five products of a collection five different photos, each filed under that collection by the shop', () => {
    for (const slug of COLLECTIONS) {
      const fbids = [SEEDED_PHOTO[slug], ...LOCAL_DEMO_PRODUCTS.filter((product) => product.collection === slug).map((product) => product.fbid)];
      expect(new Set(fbids).size, slug).toBe(5);
      for (const fbid of fbids) {
        const albumPhoto = FACEBOOK_ALBUM_PRODUCTS.find((entry) => entry.fbid === fbid);
        expect(albumPhoto?.categorySlug, `${slug}: ${fbid}`).toBe(slug);
      }
      const shown = photosForCollection(slug);
      expect(shown.length, slug).toBeGreaterThanOrEqual(5);
      expect(shown.slice(0, 4).map((photo) => photo.fbid), slug).toEqual(
        (slug === 'pakistani-collection' ? ['826513548006818', '897079974283508', '311530656171779', '311530689505109']
          : slug === 'indian-collection' ? ['556413583335424', '556413630002086', '556413576668758', '556413736668742']
          : slug === 'zb-stitch' ? ['1048662540777190', '1048662857443825', '1048662674110510', '1048663297443781']
          : ['815254669132706', '815254719132701', '815254675799372', '822031935121646']),
      );
    }
  });

  it('shows each demo product its own photo, labelled as a collection photo, and leaves unknown keys alone', () => {
    for (const product of LOCAL_DEMO_PRODUCTS) {
      expect(collectionPhotoForSeed(localDemoImageKey(product))).toMatchObject({ fbid: product.fbid, category: product.collection });
    }
    expect(collectionPhotoForSeed('products/b2000000-0000-4000-8000-000000000001/main.jpg')).toMatchObject({ fbid: SEEDED_PHOTO['pakistani-collection'] });
    expect(collectionPhotoForSeed('products/new-product/main.jpg')).toBeUndefined();
  });

  it('prices are whole paisa, and the one printed on a photo is used as it is', () => {
    for (const product of LOCAL_DEMO_PRODUCTS) {
      expect(Number.isSafeInteger(product.pricePaisa) && product.pricePaisa > 0, product.slug).toBe(true);
      expect(localDemoDescription(product)).toContain('local testing');
    }
    expect(LOCAL_DEMO_PRODUCTS.find((product) => product.fbid === '822032221788284')?.pricePaisa).toBe(150000);
  });
});
