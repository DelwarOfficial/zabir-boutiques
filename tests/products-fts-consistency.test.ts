import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * 2026-12-28 production incident: products_fts is an external-content FTS5
 * table (content='products') whose declared columns (name, description,
 * category, tags) include two columns that do NOT exist on products
 * (category/tags were replaced by category_id and dropped). Every query
 * against products_fts therefore fails with "no such column: T.category" —
 * breaking /api/search (500) and the hourly D1 backup (fail-on-skip).
 *
 * The fix migrates products_fts to declared columns that match products.
 * This test replays the migration chain and asserts the content lookup is
 * always valid — a regression here breaks search AND disaster recovery.
 */
describe('products_fts external-content consistency', () => {
  const dir = resolve('./db/migrations');

  function replay(): DatabaseSync {
    const db = new DatabaseSync(':memory:');
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      db.exec(readFileSync(resolve(dir, file), 'utf8'));
    }
    return db;
  }

  function productsColumns(db: DatabaseSync): Set<string> {
    const rows = db.prepare(`PRAGMA table_info(products)`).all() as Array<{ name: string }>;
    return new Set(rows.map((r) => r.name));
  }

  function ftsDeclaredColumns(sql: string): string[] {
    // Column lines of a fts5(...) body are bare identifiers; option lines
    // (content=, content_rowid=, tokenize=) contain '='.
    const body = sql.slice(sql.indexOf('(') + 1, sql.lastIndexOf(')'));
    return body
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/,$/, '').trim())
      .filter((l) => /^[a-z_0-9]+$/.test(l) && !l.includes('='));
  }

  it('every products_fts declared column exists on the products content table', () => {
    const db = replay();
    const row = db.prepare(`SELECT sql FROM sqlite_master WHERE name='products_fts'`).get() as { sql: string };
    expect(row).toBeDefined();
    const declared = ftsDeclaredColumns(row.sql);
    expect(declared.length).toBeGreaterThan(0);
    const products = productsColumns(db);
    const missing = declared.filter((c) => !products.has(c));
    expect(missing, `products_fts declares columns missing from products: ${missing.join(', ')}`).toEqual([]);
  });

  it('SELECT * FROM products_fts works (content lookup valid) after the full migration chain', () => {
    const db = replay();
    const rows = db.prepare(`SELECT rowid, name, description FROM products_fts LIMIT 5`).all();
    expect(Array.isArray(rows)).toBe(true);
  });

  it('fts sync triggers only reference columns that exist on products', () => {
    const db = replay();
    const products = productsColumns(db);
    for (const triggerName of ['products_fts_ai', 'products_fts_ad', 'products_fts_au']) {
      const row = db.prepare(`SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?`).get(triggerName) as { sql: string } | undefined;
      expect(row, `${triggerName} must exist`).toBeDefined();
      const refs = [...(row!.sql.matchAll(/new\.([a-z_0-9]+)/gi) ?? [])]
        .map((m) => m[1])
        .filter((c) => c !== 'rowid'); // rowid is implicit on every rowid table
      const missing = [...new Set(refs)].filter((c) => !products.has(c));
      expect(missing, `${triggerName} references missing products columns: ${missing.join(', ')}`).toEqual([]);
    }
  });
});
