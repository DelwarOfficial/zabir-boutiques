import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { validateShoeVariants, availableShoeVariant } from '../src/lib/shoe-variants';

describe('shoe inventory inputs', () => {
  it('requires a meaningful size and colour and rejects duplicate combinations', () => {
    expect(validateShoeVariants([{ size: '', color: 'Black' }])).toMatch(/size/i);
    expect(validateShoeVariants([{ size: 'One Size', color: 'Black' }])).toMatch(/size/i);
    expect(validateShoeVariants([{ size: '36', color: '' }])).toMatch(/colour/i);
    expect(validateShoeVariants([{ size: '36', color: 'Black' }, { size: '36 ', color: 'black' }])).toMatch(/duplicate/i);
    expect(validateShoeVariants([{ size: '36', color: 'Black' }, { size: '37', color: 'Black' }])).toBeNull();
  });

  it('accepts only a specified variant belonging to the product with remaining stock', async () => {
    const raw = new DatabaseSync(':memory:');
    raw.exec(`CREATE TABLE product_variants (id TEXT, product_id TEXT, size TEXT, color TEXT, is_deleted INTEGER);
      CREATE TABLE inventory_items (variant_id TEXT, quantity INTEGER, reserved_quantity INTEGER, sold_quantity INTEGER);
      INSERT INTO product_variants VALUES ('v36','shoe','36','Black',0), ('v37','shoe','37','Tan',0), ('bad','shoe',NULL,'Black',0);
      INSERT INTO inventory_items VALUES ('v36',3,1,1), ('v37',2,1,1), ('bad',10,0,0);`);
    const db = { prepare: (sql: string) => ({ bind: (...args: any[]) => ({ first: async () => raw.prepare(sql).get(...args) ?? null }) }) } as unknown as D1Database;
    expect(await availableShoeVariant(db, 'shoe', '')).toBe(false);
    expect(await availableShoeVariant(db, 'other', 'v36')).toBe(false);
    expect(await availableShoeVariant(db, 'shoe', 'v37')).toBe(false);
    expect(await availableShoeVariant(db, 'shoe', 'bad')).toBe(false);
    expect(await availableShoeVariant(db, 'shoe', 'v36')).toBe(true);
    raw.close();
  });
});

describe('empty shoe category migration', () => {
  it('is repeatable, preserves existing categories and adds no products', () => {
    const raw = new DatabaseSync(':memory:');
    raw.exec(readFileSync('db/migrations/0001_initial_v6_8a_schema.sql', 'utf8'));
    raw.exec(`INSERT INTO categories (id,name,slug,sort_order,created_at,updated_at) VALUES ('bags','Bags','bags',5,datetime('now'),datetime('now'))`);
    const migration = readFileSync('db/migrations/0080_shoes_category.sql', 'utf8');
    raw.exec(migration);
    raw.exec(migration);
    expect(raw.prepare('SELECT slug FROM categories ORDER BY sort_order').all().map(row => row.slug)).toEqual(['bags', 'shoes']);
    expect(raw.prepare('SELECT COUNT(*) AS n FROM products').get()?.n).toBe(0);
    raw.exec(readFileSync('db/migrations/rollback/0080_rollback_shoes_category.sql', 'utf8'));
    expect(raw.prepare('SELECT slug FROM categories').all().map(row => row.slug)).toEqual(['bags']);
    raw.close();
  });
});
