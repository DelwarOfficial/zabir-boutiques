import { FACEBOOK_ALBUM_PRODUCTS } from "./facebook-demo-products";
import { LOCAL_DEMO_PRODUCTS, localDemoImageKey } from "./local-demo-catalog";
import { extractR2KeyFromImageUrl } from "../lib/image-resizing";

type PhotoChoice = readonly [fbid: string, alt: string];

// Select from the store's own albums. These photos illustrate collections,
// not individual SKUs. Keep the checked-in copies and their watermarks.
// Order inside a collection matters: [0] is the photo shown on product cards,
// [1] the tile on the home page, and the rest appear on collection pages, so
// no photo is repeated on one page.
const selections: PhotoChoice[] = [
  ["826513548006818", "Red embroidered outfit with a matching dupatta"],
  ["897079974283508", "Two burgundy and gold occasionwear looks"],
  ["311530656171779", "Red embroidered fabric with labels naming the sleeve, front and back panels"],
  ["311530689505109", "Red embroidered fabric laid flat with labels naming the front, back and sleeve panels"],
  ["556413583335424", "Navy outfit with light embroidery on a dress form"],
  ["556413630002086", "Rust-colored outfit with a white dupatta on a dress form"],
  ["556413576668758", "Royal blue embroidered kurta with a white net dupatta on a dress form"],
  ["556413736668742", "Dusty pink embroidered kurta with a white net dupatta on a dress form"],
  ["1048662540777190", "Terracotta printed outfit with a draped dupatta"],
  ["1048662857443825", "Green patterned tunic with red trousers"],
  ["1048662674110510", "Green and silver embroidered long outfit worn against a wall"],
  ["1048663297443781", "Brown and red printed outfit worn while holding a basket of flowers"],
  ["815254669132706", "Layered blue-bead necklaces and matching earrings"],
  ["815254719132701", "Layered turquoise-bead necklaces and matching earrings"],
  ["815254675799372", "Black multi-strand beaded necklace with gold-tone spacers and matching earrings"],
  ["822031935121646", "Gold-tone jewellery set with pearls held in a hand"],
  ["311530609505117", "Red embroidered fabric with labels naming the dupatta, sleeves, front and back"],
  ["556413450002104", "Lime-yellow embroidered kurta with a white dupatta and trousers on a dress form"],
  ["1048662550777189", "Blue and white printed kurta with red trim, a pink dupatta and pink trousers"],
  ["822032221788284", "Two gold-tone bangles with green stones held in a hand"],
];

export const storefrontPhotos = selections.map(([fbid, alt]) => {
  const photo = FACEBOOK_ALBUM_PRODUCTS.find((entry) => entry.fbid === fbid);
  if (!photo) throw new Error(`Storefront photo ${fbid} is missing from the Facebook album inventory`);
  return {
    fbid,
    category: photo.categorySlug,
    /** The album the store filed this photo under on its Facebook page. */
    album: photo.albumName,
    src: photo.imageUrl,
    alt,
    source: `https://www.facebook.com/photo.php?fbid=${fbid}`,
  };
});

export function photosForCollection(slug: string) {
  return storefrontPhotos.filter((photo) => photo.category === slug);
}

// Seeded products have no photo of their own and each shows the first photo of
// their collection. A product of the local demo catalog shows the one photo it
// names, so five products of one collection never share a picture.
const seedImageCategories: Readonly<Record<string, string>> = {
  "products/b2000000-0000-4000-8000-000000000001/main.jpg": "pakistani-collection",
  "products/b2000000-0000-4000-8000-000000000002/main.jpg": "indian-collection",
  "products/b2000000-0000-4000-8000-000000000003/main.jpg": "zb-stitch",
  "products/b2000000-0000-4000-8000-000000000004/main.jpg": "jewelry",
};

const localDemoPhotoKeys: Readonly<Record<string, string>> = Object.fromEntries(
  LOCAL_DEMO_PRODUCTS.map((product) => [localDemoImageKey(product), product.fbid]),
);

export function collectionPhotoForSeed(imageUrl: string) {
  const key = extractR2KeyFromImageUrl(imageUrl);
  if (!key) return undefined;
  const ownPhoto = localDemoPhotoKeys[key];
  if (ownPhoto) return storefrontPhotos.find((photo) => photo.fbid === ownPhoto);
  const category = seedImageCategories[key];
  return category ? photosForCollection(category)[0] : undefined;
}
