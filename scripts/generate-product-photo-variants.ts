import { writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { storefrontPhotos } from "../src/data/storefront-photos";

// Resize checked-in shop photos without cropping or enlarging them.
const manifest: Record<string, { src: string; width: number; height: number }[]> = {};
for (const photo of storefrontPhotos) {
  const input = path.join("public", photo.src);
  const metadata = await sharp(input).metadata();
  if (!metadata.width) throw new Error(`Missing width: ${input}`);
  const widths = [...new Set([400, 720, 1200].map((width) => Math.min(width, metadata.width!)))];
  manifest[photo.src] = [];
  for (const width of widths) {
    const src = photo.src.replace(/\.[^.]+$/, `-product-${width}.webp`);
    const output = await sharp(input).rotate().resize({ width, withoutEnlargement: true })
      .webp({ quality: 80 }).toFile(path.join("public", src));
    manifest[photo.src].push({ src, width: output.width, height: output.height });
  }
}
await writeFile("src/data/product-photo-variants.json", `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Generated responsive variants for ${Object.keys(manifest).length} shop photos.`);
