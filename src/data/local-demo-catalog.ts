/**
 * Local demo catalog [local testing only]
 *
 * Four products in each of four collections, which with each collection's
 * seeded product makes five. They exist only in a local database:
 * scripts/load-local-demo-catalog.ts writes them there. They let a customer's
 * whole path be exercised on one machine, from a collection page with five
 * different photos to an order paid on delivery.
 *
 * Honesty rules, in line with facebook-demo-products.ts:
 * - A name says what the photo shows; nothing about fabric, origin or brand.
 * - A price is a placeholder, except the one printed on its own photo.
 * - A product shows a photo from its collection's album, which the storefront
 *   labels "Collection photo": it is not a photo of this item.
 * - Nothing here is merged into CATALOG_PRODUCTS or any seed. Bags, which has
 *   no album on the shop's page, gets no demo product.
 */
import { FACEBOOK_ALBUM_PRODUCTS } from "./facebook-demo-products";

export type LocalDemoCollection = "pakistani-collection" | "indian-collection" | "zb-stitch" | "jewelry";

export type LocalDemoProduct = {
  /** 11 to 30: the seeded products use 1 to 4 of each id series. */
  number: number;
  collection: LocalDemoCollection;
  slug: string;
  name: string;
  pricePaisa: number;
  /** The Facebook photo that stands in for this product's own photo. */
  fbid: string;
};

const SERIES = { product: "b2000000", variant: "c3000000", inventory: "d4000000", image: "e5000000" } as const;

const id = (series: keyof typeof SERIES, number: number) => `${SERIES[series]}-0000-4000-8000-${String(number).padStart(12, "0")}`;

export const LOCAL_DEMO_PRODUCTS: readonly LocalDemoProduct[] = [
  // Pakistani Collection
  { number: 11, collection: "pakistani-collection", slug: "demo-burgundy-and-gold-occasion-wear", name: "Burgundy and gold occasion wear", pricePaisa: 599900, fbid: "897079974283508" },
  { number: 12, collection: "pakistani-collection", slug: "demo-red-three-piece-front-and-back", name: "Red embroidered three-piece with labelled front and back panels", pricePaisa: 649900, fbid: "311530656171779" },
  { number: 13, collection: "pakistani-collection", slug: "demo-red-three-piece-sleeves", name: "Red embroidered three-piece with labelled sleeve panels", pricePaisa: 749900, fbid: "311530689505109" },
  { number: 14, collection: "pakistani-collection", slug: "demo-red-three-piece-dupatta", name: "Red embroidered three-piece with embroidered dupatta and daman", pricePaisa: 549900, fbid: "311530609505117" },
  // Indian Collection
  { number: 15, collection: "indian-collection", slug: "demo-rust-outfit-white-dupatta", name: "Rust-colored outfit with a white dupatta", pricePaisa: 349900, fbid: "556413630002086" },
  { number: 16, collection: "indian-collection", slug: "demo-royal-blue-kurta-net-dupatta", name: "Royal blue embroidered kurta with a net dupatta", pricePaisa: 429900, fbid: "556413576668758" },
  { number: 17, collection: "indian-collection", slug: "demo-dusty-pink-kurta-net-dupatta", name: "Dusty pink embroidered kurta with a net dupatta", pricePaisa: 399900, fbid: "556413736668742" },
  { number: 18, collection: "indian-collection", slug: "demo-lime-yellow-kurta-white-dupatta", name: "Lime-yellow embroidered kurta with a white dupatta", pricePaisa: 499900, fbid: "556413450002104" },
  // ZB Stitch
  { number: 19, collection: "zb-stitch", slug: "demo-green-tunic-red-trousers", name: "Green patterned tunic with red trousers", pricePaisa: 249900, fbid: "1048662857443825" },
  { number: 20, collection: "zb-stitch", slug: "demo-green-silver-embroidered-outfit", name: "Green and silver embroidered long outfit", pricePaisa: 329900, fbid: "1048662674110510" },
  { number: 21, collection: "zb-stitch", slug: "demo-brown-red-printed-outfit", name: "Brown and red printed outfit", pricePaisa: 289900, fbid: "1048663297443781" },
  { number: 22, collection: "zb-stitch", slug: "demo-blue-white-printed-kurta", name: "Blue and white printed kurta with a pink dupatta", pricePaisa: 199900, fbid: "1048662550777189" },
  // Jewelry
  { number: 23, collection: "jewelry", slug: "demo-turquoise-bead-necklace-set", name: "Layered turquoise-bead necklaces and matching earrings", pricePaisa: 149900, fbid: "815254719132701" },
  { number: 24, collection: "jewelry", slug: "demo-black-beaded-necklace-set", name: "Black multi-strand beaded necklace and matching earrings", pricePaisa: 189900, fbid: "815254675799372" },
  { number: 25, collection: "jewelry", slug: "demo-gold-tone-jewellery-set-pearls", name: "Gold-tone jewellery set with pearls", pricePaisa: 249900, fbid: "822031935121646" },
  // The price is the one printed on this photo.
  { number: 26, collection: "jewelry", slug: "demo-gold-tone-bangles-green-stones", name: "Gold-tone bangles with green stones", pricePaisa: 150000, fbid: "822032221788284" },
];

export const localDemoProductId = (product: LocalDemoProduct) => id("product", product.number);
export const localDemoVariantId = (product: LocalDemoProduct) => id("variant", product.number);
export const localDemoInventoryId = (product: LocalDemoProduct) => id("inventory", product.number);
export const localDemoImageId = (product: LocalDemoProduct) => id("image", product.number);

/** The storage key of the photo row each demo product carries, as the seeded products do. */
export const localDemoImageKey = (product: LocalDemoProduct) => `products/${localDemoProductId(product)}/main.jpg`;

export const localDemoSku = (product: LocalDemoProduct) => product.slug.toUpperCase().replace(/-/g, "_");

export function localDemoDescription(product: LocalDemoProduct): string {
  const album = FACEBOOK_ALBUM_PRODUCTS.find((entry) => entry.fbid === product.fbid)?.albumName;
  return `Demo item for local testing. Its photo comes from the shop's "${album}" album and shows the collection, not this item.`;
}
