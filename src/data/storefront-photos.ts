import { FACEBOOK_ALBUM_PRODUCTS } from "./facebook-demo-products";
import { extractR2KeyFromImageUrl } from "../lib/image-resizing";

type PhotoChoice = readonly [fbid: string, alt: string];

// Select from the store's own albums. These photos illustrate collections,
// not individual SKUs. Keep the checked-in copies and their watermarks.
const selections: PhotoChoice[] = [
  ["826513548006818", "Red embroidered outfit with a matching dupatta"],
  ["897079974283508", "Two burgundy and gold occasionwear looks"],
  ["556413583335424", "Navy outfit with light embroidery on a dress form"],
  ["556413630002086", "Rust-colored outfit with a white dupatta"],
  ["1048662540777190", "Terracotta printed outfit with a draped dupatta"],
  ["1048662857443825", "Green patterned tunic with red trousers"],
  ["815254669132706", "Layered blue-bead necklaces and matching earrings"],
  ["815254719132701", "Layered turquoise-bead necklaces and matching earrings"],
];

export const storefrontPhotos = selections.map(([fbid, alt]) => {
  const photo = FACEBOOK_ALBUM_PRODUCTS.find((entry) => entry.fbid === fbid);
  if (!photo) throw new Error(`Storefront photo ${fbid} is missing from the Facebook album inventory`);
  return {
    category: photo.categorySlug,
    src: photo.imageUrl,
    alt,
    source: `https://www.facebook.com/photo.php?fbid=${fbid}`,
  };
});

export function photosForCollection(slug: string) {
  return storefrontPhotos.filter((photo) => photo.category === slug);
}

const seedImageCategories: Readonly<Record<string, string>> = {
  "products/b2000000-0000-4000-8000-000000000001/main.jpg": "pakistani-collection",
  "products/b2000000-0000-4000-8000-000000000002/main.jpg": "indian-collection",
  "products/b2000000-0000-4000-8000-000000000003/main.jpg": "zb-stitch",
  "products/b2000000-0000-4000-8000-000000000004/main.jpg": "jewelry",
};

export function collectionPhotoForSeed(imageUrl: string) {
  const key = extractR2KeyFromImageUrl(imageUrl);
  const category = key ? seedImageCategories[key] : undefined;
  return category ? photosForCollection(category)[0] : undefined;
}
