import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import path from "node:path";
import variants from "../src/data/product-photo-variants.json";
import { storefrontPhotos } from "../src/data/storefront-photos";
import { productImageAttrs, PRODUCT_DETAIL_SIZES } from "../src/lib/image-resizing";
import { ProductGallery } from "../src/islands/ProductGallery";

describe("responsive product photos", () => {
  it("provides real, correctly labelled, non-upscaled variants for every shop photo", async () => {
    for (const photo of storefrontPhotos) {
      const images = variants[photo.src as keyof typeof variants];
      expect(images.length).toBeGreaterThan(1);
      const original = await sharp(path.join("public", photo.src)).metadata();
      for (const image of images) {
        const actual = await sharp(path.join("public", image.src)).metadata();
        expect(actual.width).toBe(image.width);
        expect(actual.height).toBe(image.height);
        expect(image.width).toBeLessThanOrEqual(original.width!);
        expect(image.width / image.height).toBeCloseTo(original.width! / original.height!, 2);
      }
      const attrs = productImageAttrs(photo.src, "detail", { sizes: PRODUCT_DETAIL_SIZES });
      expect(attrs.src).toBe(photo.src);
      expect(attrs.srcset).toBe(images.map((image) => `${image.src} ${image.width}w`).join(", "));
    }
  });

  it("renders gallery srcset and sizes before hydration for both local and R2 images", () => {
    for (const url of [storefrontPhotos[0].src, "/products/example/main.jpg"]) {
      const markup = renderToStaticMarkup(<ProductGallery imageUrls={[url]} title="Product" />);
      expect(markup).toContain('srcSet=');
      expect(markup).toContain('sizes=');
      expect(markup).toContain('fetchPriority="high"');
      expect(markup).toContain(url.startsWith("/products/") ? '800w' : '720w');
    }
  });
});
