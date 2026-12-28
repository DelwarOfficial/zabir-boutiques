import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FACEBOOK_PHOTO_PROVENANCE } from "../src/data/facebook-demo-products";
import { collectionPhotoForSeed, photosForCollection, storefrontPhotos } from "../src/data/storefront-photos";

describe("storefront Facebook photos", () => {
  it("only uses bundled photos with provenance from the same Facebook album", () => {
    for (const photo of storefrontPhotos) {
      expect(existsSync(`public${photo.src}`), photo.src).toBe(true);
      expect(FACEBOOK_PHOTO_PROVENANCE.some((entry) =>
        entry.sourceUrl === photo.source && entry.albumName
      )).toBe(true);
    }
    expect(photosForCollection("bags")).toEqual([]);
  });

  it("substitutes only known demo image keys and keeps new SKU photos intact", () => {
    const seed = "products/b2000000-0000-4000-8000-000000000001";
    expect(collectionPhotoForSeed(`/cdn-cgi/image/width=400/${seed}/main.jpg`))
      .toMatchObject({ category: "pakistani-collection" });
    expect(collectionPhotoForSeed(`${seed}/uploaded-original.jpg`)).toBeUndefined();
    expect(collectionPhotoForSeed("products/new-product/main.jpg")).toBeUndefined();
  });
});
