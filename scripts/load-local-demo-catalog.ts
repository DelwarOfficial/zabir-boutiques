/**
 * Writes the local demo catalog into a local database [local testing only]
 *
 *   npx tsx scripts/load-local-demo-catalog.ts --db <sqlite file> [--snapshot]
 *
 * The file must be this machine's own D1 storage, under .cloudflare/state or
 * .wrangler/state; the script refuses anything else, so it cannot reach the
 * shop's database. Stop the preview before running it. Running it again is
 * safe: every row is updated in place, nothing is deleted, and stock counters
 * are left as they are. A copy of the database file is kept beside it first.
 * --snapshot also rewrites src/data/*-snapshot.json from this database: keep
 * a copy of those two files first if you want the four seeded products back.
 */
import { DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";
import {
  LOCAL_DEMO_PRODUCTS,
  localDemoDescription,
  localDemoImageId,
  localDemoImageKey,
  localDemoInventoryId,
  localDemoProductId,
  localDemoSku,
  localDemoVariantId,
} from "../src/data/local-demo-catalog";
import { storefrontPhotos } from "../src/data/storefront-photos";

const args = process.argv.slice(2);
const given = args.find((arg) => arg.startsWith("--db="))?.slice("--db=".length) ?? (args.includes("--db") ? args[args.indexOf("--db") + 1] : undefined);
if (!given) {
  console.error("usage: npx tsx scripts/load-local-demo-catalog.ts --db <sqlite file under .cloudflare/state or .wrangler/state>");
  process.exit(2);
}

const file = isAbsolute(given) ? given : resolve(given);
if (!/\/\.(cloudflare|wrangler)\/state\//.test(file.split(sep).join("/")) || !existsSync(file)) {
  console.error(`Refusing: "${given}" is not an existing file under .cloudflare/state or .wrangler/state.`);
  process.exit(1);
}

copyFileSync(file, `${file}.before-local-demo-catalog`);
const db = new DatabaseSync(file);
db.exec("PRAGMA foreign_keys = ON");

const slugs = [...new Set(LOCAL_DEMO_PRODUCTS.map((product) => product.collection))];
const categoryRows = db
  .prepare(`SELECT id, slug FROM categories WHERE slug IN (${slugs.map((_, i) => `?${i + 1}`).join(",")})`)
  .all(...slugs) as Array<{ id: string; slug: string }>;
const categoryId = new Map(categoryRows.map((row) => [row.slug, row.id]));
const missing = slugs.filter((slug) => !categoryId.has(slug));
if (missing.length) {
  db.close();
  console.error(`Refusing: the database has no category row for ${missing.join(", ")}.`);
  process.exit(1);
}

const now = new Date().toISOString().slice(0, 19).replace("T", " ");
// Older than the seeded products (2026-06-04), which the listing orders newest first:
// each collection then shows its seeded product, then the four demo products in number order.
const created = (product: LocalDemoProduct) => `2026-06-03 00:00:${String(30 - product.number).padStart(2, "0")}`;

db.exec("BEGIN");
for (const product of LOCAL_DEMO_PRODUCTS) {
  const id = localDemoProductId(product);
  const variantId = localDemoVariantId(product);
  const wasCreated = created(product);
  const alt = storefrontPhotos.find((photo) => photo.fbid === product.fbid)?.alt ?? null;

  db.prepare(
    `INSERT INTO products (id, name, slug, description, category_id, price_paisa, compare_price_paisa, status, is_featured, created_by, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, 'published', 0, NULL, ?7, ?8)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name, slug = excluded.slug, description = excluded.description, category_id = excluded.category_id,
       price_paisa = excluded.price_paisa, compare_price_paisa = NULL, status = 'published', is_featured = 0,
       created_at = excluded.created_at, updated_at = excluded.updated_at`,
  ).run(id, product.name, product.slug, localDemoDescription(product), categoryId.get(product.collection), product.pricePaisa, wasCreated, now);

  db.prepare(
    `INSERT INTO product_variants (id, product_id, sku, size, color, price_paisa, is_deleted, created_at, updated_at)
     VALUES (?1, ?2, ?3, 'M', NULL, ?4, 0, ?5, ?5)
     ON CONFLICT(id) DO UPDATE SET
       sku = excluded.sku, size = 'M', color = NULL, price_paisa = excluded.price_paisa, is_deleted = 0, updated_at = excluded.updated_at`,
  ).run(variantId, id, localDemoSku(product), product.pricePaisa, wasCreated);

  // Stock counters are left as they are on a later run, so orders already placed still add up.
  db.prepare(
    `INSERT INTO inventory_items (id, variant_id, quantity, reserved_quantity, sold_quantity, is_available, updated_at)
     VALUES (?1, ?2, 100, 0, 0, 1, ?3)
     ON CONFLICT(id) DO UPDATE SET is_available = 1, updated_at = excluded.updated_at`,
  ).run(localDemoInventoryId(product), variantId, now);

  db.prepare(
    `INSERT INTO product_images (id, product_id, r2_key, alt_text, sort_order, is_compressed, width, height, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, 0, 0, NULL, NULL, ?5, ?5)
     ON CONFLICT(id) DO UPDATE SET r2_key = excluded.r2_key, alt_text = excluded.alt_text, sort_order = 0, updated_at = excluded.updated_at`,
  ).run(localDemoImageId(product), id, localDemoImageKey(product), alt, wasCreated);
}
db.exec("COMMIT");
const broken = db.prepare("PRAGMA foreign_key_check").all() as unknown[];
if (broken.length) {
  console.error(`Refusing to continue: ${broken.length} foreign key violation(s) after the write.`);
  process.exit(1);
}

const count = db
  .prepare(
    `SELECT c.slug AS slug, COUNT(*) AS n FROM products p JOIN categories c ON c.id = p.category_id
     WHERE p.slug LIKE 'demo-%' GROUP BY c.slug ORDER BY c.slug`,
  )
  .all() as Array<{ slug: string; n: number }>;

console.log(`Wrote ${LOCAL_DEMO_PRODUCTS.length} demo products into ${given}`);
for (const row of count) console.log(`  ${row.slug}: ${row.n} demo product(s)`);

// With --snapshot, also write the two files the storefront reads its catalog from at build
// time. scripts/build-static-snapshots.ts writes them from the shop's database; these come
// from the local one, so the demo products appear on local pages only. A deploy rebuilds
// the snapshot from the shop's database, and they never leave this machine.
if (args.includes("--snapshot")) {
  const categories = db
    .prepare(
      `SELECT c.slug, c.name, p.slug AS parent_slug, c.meta_title, c.meta_description
       FROM categories c
       LEFT JOIN categories p ON p.id = c.parent_id
       WHERE c.is_active = 1
       ORDER BY c.sort_order ASC`,
    )
    .all();
  const products = db
    .prepare(
      `SELECT
         p.id, p.slug, p.name,
         COALESCE(parent.slug, c.slug) AS category_slug,
         c.slug AS subcategory_slug,
         COALESCE(v.price_paisa, p.price_paisa) AS price_paisa,
         COALESCE('/cdn-cgi/image/fit=cover,width=512/' || pi.r2_key, NULL) AS image_url,
         v.id AS variant_id,
         v.variant_label,
         MAX(0, COALESCE(i.quantity, 0) - COALESCE(i.reserved_quantity, 0) - COALESCE(i.sold_quantity, 0)) AS available_quantity
       FROM products p
       JOIN categories c ON c.id = p.category_id
       LEFT JOIN categories parent ON parent.id = c.parent_id
       JOIN (
         SELECT pv.*,
           COALESCE(NULLIF(TRIM(COALESCE(pv.size, '') || CASE WHEN pv.size IS NOT NULL AND pv.color IS NOT NULL THEN ' / ' ELSE '' END || COALESCE(pv.color, '')), ''), pv.sku) AS variant_label,
           ROW_NUMBER() OVER (PARTITION BY pv.product_id ORDER BY pv.created_at ASC) AS rn
         FROM product_variants pv
         WHERE pv.is_deleted = 0
       ) v ON v.product_id = p.id AND v.rn = 1
       LEFT JOIN inventory_items i ON i.variant_id = v.id
       LEFT JOIN product_images pi ON pi.product_id = p.id AND pi.sort_order = 0
       WHERE p.status = 'published'
       ORDER BY p.created_at DESC`,
    )
    .all();
  if (!categories.length || !products.length) {
    console.error("Refusing to write a snapshot with no categories or no published products.");
    process.exit(1);
  }
  mkdirSync("src/data", { recursive: true });
  writeFileSync("src/data/categories-snapshot.json", JSON.stringify(categories, null, 2));
  writeFileSync("src/data/products-snapshot.json", JSON.stringify(products, null, 2));
  console.log(`Wrote the local snapshot: ${categories.length} categories, ${products.length} products`);
}

db.close();
