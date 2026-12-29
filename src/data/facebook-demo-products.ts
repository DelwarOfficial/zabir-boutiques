/**
 * Facebook demo catalog [dev-only]
 *
 * 12 photos collected from the Zabir Boutiques Facebook page
 * (https://www.facebook.com/zabirboutiques/photos) via the operator's
 * authenticated browser session on 2026-12-27. Photo files live in
 * public/assets/demo/ (checked in as-is; no hotlinking, no edits —
 * page watermarks preserved).
 *
 * Honesty rules enforced by tests/facebook-demo-catalog.test.ts:
 * - Titles are neutral ("Facebook Look NN (Demo)") — no fabric/origin/brand
 *   claims the photos don't state.
 * - Prices/stock/variants are placeholder demo values, clearly labelled.
 * - Nothing here enters the production snapshot, DB seeds, or the real
 *   CATALOG_PRODUCTS; demo slugs/ids never reach checkout because the
 *   variants do not exist in D1 (server-side rejection by construction).
 * - DEMO_CATALOG_ENABLED is true only in dev; the /demo pages and the
 *   homepage demo section render nothing in a production build.
 */
import type { DemoProduct } from "./demo-products";

export type FacebookDemoProduct = DemoProduct & {
  fbid: string;
  isDemo: true;
};

export type FacebookPhotoProvenance = {
  fbid: string;
  sourceUrl: string;
  collectedAt: string;
  /** Facebook album the photo came from — the page's own categorization. */
  albumName?: string;
};

// Readable outside Vite as well (a plain Node script that loads the album
// inventory), where import.meta.env does not exist.
export const DEMO_CATALOG_ENABLED: boolean = import.meta.env?.DEV ?? false;

const PHOTO_IDS = [
  "1501311852178921",
  "1501311805512259",
  "1501311758845597",
  "1501311705512269",
  "1501209588855814",
  "1501209532189153",
  "1501209472189159",
  "1501209408855832",
  "1501209318855841",
  "1501178442192262",
  "1501178392192267",
  "1501097988866974",
] as const;

const COLLECTED_AT = "2026-12-27";

export const FACEBOOK_PHOTO_PROVENANCE: FacebookPhotoProvenance[] = PHOTO_IDS.map((fbid) => ({
  fbid,
  sourceUrl: `https://www.facebook.com/photo.php?fbid=${fbid}`,
  collectedAt: COLLECTED_AT,
}));

export const FACEBOOK_DEMO_PRODUCTS: FacebookDemoProduct[] = PHOTO_IDS.map((fbid, index) => {
  const n = String(index + 1).padStart(2, "0");
  return {
    id: `zb-fb-demo-${n}`,
    slug: `facebook-look-${n}-demo`,
    fbid,
    title: `Facebook Look ${n} (Demo)`,
    categorySlug: "zb-stitch",
    subcategorySlug: "zb-ready-to-wear",
    pricePaisa: 350000,
    imageUrl: `/assets/demo/fb-${fbid}.jpg`,
    variantId: `var-fb-look-${n}`,
    variantLabel: "Demo variant",
    availableQuantity: 5,
    isDemo: true,
  };
});

export function facebookDemoProductBySlug(slug: string) {
  return (
    FACEBOOK_DEMO_PRODUCTS.find((product) => product.slug === slug) ??
    FACEBOOK_ALBUM_PRODUCTS.find((product) => product.slug === slug) ??
    null
  );
}

/**
 * Album-sourced demo products for live category-page testing. Each photo
 * comes from a page album the store itself curated, so the category is the
 * page's own ground truth (not a guess from the image):
 *   Pakistani Collection -> "Pakistani Collection 🇨🇨🇨🇨"
 *   Indian Collection    -> "LUCKNOW"
 *   ZB Stitch            -> "zb stitch"
 *   Jewelry              -> "Pakistani Jewellery"
 * There is no bags album on the page, so Bags stays unfilled.
 * These are merged into CATALOG_PRODUCTS only when the production snapshot
 * is absent (dev/test), and every item carries isDemo: true — catalog
 * cards and PDPs show a demo chip and no order affordances.
 */
export type FacebookAlbumProduct = FacebookDemoProduct & { albumName: string };

const ALBUM_SOURCES = [
  { categorySlug: "pakistani-collection", albumName: "Pakistani Collection", fbids: ["311330876191757", "311530609505117", "311530656171779", "311530689505109", "826513548006818", "897079974283508"] },
  { categorySlug: "indian-collection", albumName: "LUCKNOW", fbids: ["556413450002104", "556413583335424", "556413576668758", "556413736668742", "556413466668769", "556413630002086"] },
  { categorySlug: "zb-stitch", albumName: "zb stitch", fbids: ["1048662540777190", "1048663297443781", "1048662550777189", "1048663280777116", "1048662857443825", "1048662674110510"] },
  { categorySlug: "jewelry", albumName: "Pakistani Jewellery", fbids: ["815254669132706", "815254675799372", "815254719132701", "822031935121646", "822032048454968", "822032221788284"] },
] as const;

const ALBUM_COLLECTED_AT = "2026-12-27";

export const FACEBOOK_ALBUM_PRODUCTS: FacebookAlbumProduct[] = ALBUM_SOURCES.flatMap((source) =>
  source.fbids.map((fbid, index) => {
    const n = String(index + 1).padStart(2, "0");
    return {
      id: `zb-fb-album-${source.categorySlug}-${n}`,
      slug: `facebook-${source.categorySlug}-${n}-demo`,
      fbid,
      title: `Facebook ${source.categorySlug.replace("-collection", "")} look ${n} (Demo)`,
      categorySlug: source.categorySlug,
      subcategorySlug: source.categorySlug,
      pricePaisa: 350000,
      imageUrl: `/assets/demo/fb-${fbid}.jpg`,
      variantId: `var-fb-album-${fbid}`,
      variantLabel: "Demo variant",
      availableQuantity: 5,
      albumName: source.albumName,
      isDemo: true,
    };
  }),
);

FACEBOOK_ALBUM_PRODUCTS.forEach((product) => {
  FACEBOOK_PHOTO_PROVENANCE.push({
    fbid: product.fbid,
    sourceUrl: `https://www.facebook.com/photo.php?fbid=${product.fbid}`,
    collectedAt: ALBUM_COLLECTED_AT,
    albumName: product.albumName,
  });
});

/** All Facebook demo items (grid "looks" + album-sourced category fills). */
export const ALL_FACEBOOK_DEMO_PRODUCTS: Array<FacebookDemoProduct | FacebookAlbumProduct> = [
  ...FACEBOOK_DEMO_PRODUCTS,
  ...FACEBOOK_ALBUM_PRODUCTS,
];
