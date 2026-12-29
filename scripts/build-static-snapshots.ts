/**
 * Build-Time D1 Access Strategy [v6.8A]
 * SSG pages use build-time snapshots created by a prebuild script
 * that calls the D1 REST API with a scoped read-only token.
 *
 * Required env vars: CF_ACCOUNT_ID, CF_D1_DATABASE_ID, CF_D1_READ_TOKEN
 * Generated src/data/*.json files are build artifacts and must be gitignored.
 * If snapshot generation fails, build must fail.
 */
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';

/**
 * Build-Time D1 Access Strategy [v6.8A]
 * SSG pages use build-time snapshots created by a prebuild script
 * that calls the D1 REST API with a scoped read-only token.
 *
 * Env vars: CF_D1_READ_TOKEN is always required (a secret — never in the
 * repo). CF_ACCOUNT_ID and CF_D1_DATABASE_ID may be set explicitly, but
 * default to wrangler.jsonc (account_id and the DB binding), so Cloudflare
 * Builds only needs the token as a build variable.
 * Generated src/data/*.json files are build artifacts and must be gitignored.
 * If snapshot generation fails, build must fail.
 */

// wrangler.jsonc is JSONC. Strip comments (line + block, string-aware) and
// trailing commas so the binding can be resolved without a dependency.
function readWranglerConfig(): any | null {
  try {
    const text = readFileSync('wrangler.jsonc', 'utf8');
    let out = '';
    let inString = false;
    let escaped = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      const next = text[i + 1];
      if (inString) {
        out += c;
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') inString = false;
        continue;
      }
      if (c === '"') {
        inString = true;
        out += c;
        continue;
      }
      if (c === '/' && next === '/') {
        while (i < text.length && text[i] !== '\n') i++;
        out += '\n';
        continue;
      }
      if (c === '/' && next === '*') {
        i += 2;
        while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
        i++;
        continue;
      }
      out += c;
    }
    return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
  } catch {
    return null;
  }
}

const wrangler = readWranglerConfig();
const envName = process.env.WRANGLER_ENV;
const envBlock = envName ? wrangler?.env?.[envName] : undefined;
const dbBinding =
  envBlock?.d1_databases?.find((d: any) => d.binding === 'DB') ??
  wrangler?.d1_databases?.find((d: any) => d.binding === 'DB');

const ACCOUNT = process.env.CF_ACCOUNT_ID ?? wrangler?.account_id;
const DB_ID = process.env.CF_D1_DATABASE_ID ?? dbBinding?.database_id;
const TOKEN = process.env.CF_D1_READ_TOKEN;

if (!ACCOUNT || !DB_ID || !TOKEN) {
  // RT-08: fail closed. Previously this exited 0 and production silently
  // shipped the seed/demo fallback catalog while the live D1 catalog
  // diverged (featured product PDPs 404'd). Local preview without D1
  // access must opt in explicitly with ALLOW_MISSING_SNAPSHOT=1.
  if (process.env.ALLOW_MISSING_SNAPSHOT === '1') {
    console.warn('[snapshots] Missing CF_D1_READ_TOKEN (account/database resolve from wrangler.jsonc).');
    console.warn('[snapshots] ALLOW_MISSING_SNAPSHOT=1 — skipping snapshot generation (local preview only).');
    process.exit(0);
  }
  const missing = [!ACCOUNT && 'CF_ACCOUNT_ID', !DB_ID && 'CF_D1_DATABASE_ID', !TOKEN && 'CF_D1_READ_TOKEN']
    .filter(Boolean)
    .join(', ');
  console.error(`[snapshots] Missing required env vars: ${missing}`);
  console.error('[snapshots] CF_D1_READ_TOKEN is the only secret needed on Cloudflare Builds — account and database default to wrangler.jsonc. Refusing to build without the D1 snapshot. ALLOW_MISSING_SNAPSHOT=1 skips for local preview.');
  process.exit(1);
}

const BASE_URL = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${DB_ID}/query`;

async function d1Query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const res = await fetch(BASE_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql, params })
  });
  const json = await res.json() as any;
  if (!json.success) throw new Error(`D1 REST error: ${JSON.stringify(json.errors)}`);
  return json.result?.[0]?.results as T[] ?? [];
}

mkdirSync('./src/data', { recursive: true });

const categories = await d1Query(
  `SELECT c.slug, c.name, p.slug AS parent_slug, c.meta_title, c.meta_description
   FROM categories c
   LEFT JOIN categories p ON p.id = c.parent_id
   WHERE c.is_active = 1
   ORDER BY c.sort_order ASC`
);

const products = await d1Query(
  `SELECT
     p.id,
     p.slug,
     p.name,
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
   ORDER BY p.created_at DESC`
);

if (categories.length === 0) throw new Error('Snapshot failed: zero active categories');
if (products.length === 0) throw new Error('Snapshot failed: zero published products');

writeFileSync('./src/data/categories-snapshot.json', JSON.stringify(categories, null, 2));
writeFileSync('./src/data/products-snapshot.json', JSON.stringify(products, null, 2));

console.log(`[snapshots] Generated ${categories.length} categories, ${products.length} products`);
