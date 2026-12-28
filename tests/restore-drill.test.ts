import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { decryptBackup, verifyBackupSignature, restoreAndCount } from '../scripts/restore-drill.mjs';
import { backupD1ToR2 } from '../src/lib/maintenance/backup';

/**
 * RT-12 phase 8: real restore drill core. The dump format mirrors
 * backupD1ToR2 exactly: [iv(12) | ciphertext | tag(16)] AES-256-GCM with
 * key = sha256(secret), HMAC-SHA256-plaintext signature, and a SQL dump
 * of `-- Table: <name> (<n> rows)` comment headers + DELETE/INSERT pairs.
 */

function encryptForTest(plaintext: string, keyMaterial: string): Buffer {
  const key = createHash('sha256').update(keyMaterial, 'utf8').digest();
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return Buffer.concat([iv, ct, c.getAuthTag()]);
}

let migrationsDir: string;

beforeAll(() => {
  migrationsDir = mkdtempSync(join(tmpdir(), 'drill-migrations-'));
  writeFileSync(
    join(migrationsDir, '0001_init.sql'),
    `CREATE TABLE customers (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE products (id TEXT PRIMARY KEY, title TEXT NOT NULL);
CREATE TABLE order_items (id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id));
CREATE TABLE rate_limit_counters (route TEXT NOT NULL, window_start TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (route, window_start));
`,
  );
});

afterAll(() => {
  rmSync(migrationsDir, { recursive: true, force: true });
});

function sampleDump(): string {
  return [
    '-- Zabir Boutiques D1 backup 2026-12-28',
    'PRAGMA foreign_keys = OFF;',
    'BEGIN TRANSACTION;',
    '-- Table: customers (2 rows)',
    "DELETE FROM customers;",
    "INSERT INTO customers (id,name) VALUES ('c1','Alice'),('c2','Bob');",
    '-- Table: products (1 rows)',
    "DELETE FROM products;",
    "INSERT INTO products (id,title) VALUES ('p1','Saree');",
    '-- Table: rate_limit_counters (0 rows)',
    '-- Table: order_items (0 rows)',
    'COMMIT;',
    'PRAGMA foreign_keys = ON;',
  ].join('\n');
}

describe('RT-12: restore drill core', () => {
  it('exports inventory rows that SQLite can insert into a table with generated availability', async () => {
    const source = new DatabaseSync(':memory:');
    const target = new DatabaseSync(':memory:');
    const schema = `CREATE TABLE inventory_items (
      id TEXT, variant_id TEXT, quantity INTEGER, reserved_quantity INTEGER,
      sold_quantity INTEGER, is_available INTEGER, updated_at TEXT,
      available INTEGER GENERATED ALWAYS AS (quantity - reserved_quantity - sold_quantity) STORED
    );`;
    try {
      source.exec(schema);
      target.exec(schema);
      source.exec("INSERT INTO inventory_items VALUES ('item', 'variant', 8, 2, 1, 1, '2026-12-28');");
      const db = {
        prepare(sql: string) {
          return {
            all: async () => ({ results: sql.includes('FROM inventory_items') ? source.prepare(sql).all() : [] }),
            bind: () => ({ run: async () => ({ success: true }) }),
          };
        },
      } as unknown as D1Database;
      let artifact: Uint8Array | undefined;
      const bucket = {
        put: async (_key: string, bytes: Uint8Array) => { artifact = bytes; },
        list: async () => ({ objects: [] }),
      } as unknown as R2Bucket;
      await backupD1ToR2(db, bucket, { BACKUP_ENCRYPTION_KEY: 'test-fixture-key' });
      const dump = decryptBackup(artifact!, 'test-fixture-key').toString('utf8');
      target.exec(dump);
      expect(target.prepare('SELECT available FROM inventory_items').get()).toMatchObject({ available: 5 });
    } finally {
      source.close();
      target.close();
    }
  });

  it('decrypts an AES-256-GCM [iv|ct|tag] artifact with key = sha256(secret)', () => {
    const enc = encryptForTest('restore me', 'secret-material');
    const pt = Buffer.from(decryptBackup(new Uint8Array(enc), 'secret-material')).toString('utf8');
    expect(pt).toBe('restore me');
  });

  it('rejects a tampered ciphertext (GCM authentication)', () => {
    const enc = encryptForTest('integrity matters', 'k');
    const tampered = new Uint8Array(enc);
    tampered[tampered.length - 1] ^= 0x01; // flip one bit in the auth tag
    expect(() => decryptBackup(tampered, 'k')).toThrow();
  });

  it('rejects the wrong key material', () => {
    const enc = encryptForTest('x', 'right-key');
    expect(() => decryptBackup(new Uint8Array(enc), 'wrong-key')).toThrow();
  });

  it('verifies the HMAC-SHA256 plaintext signature and rejects mismatch', () => {
    const sig = createHmac('sha256', 'sig-secret').update('plaintext-body').digest('hex');
    expect(verifyBackupSignature('plaintext-body', sig, 'sig-secret')).toBe(true);
    expect(verifyBackupSignature('plaintext-body ', sig, 'sig-secret')).toBe(false);
    expect(verifyBackupSignature('plaintext-body', sig, 'other')).toBe(false);
  });

  it('restores the dump into a scratch DB and matches executed row counts to the dump manifest', () => {
    const r = restoreAndCount(sampleDump(), { migrationsDir });
    expect(r.ok).toBe(true);
    expect(r.executedCounts).toEqual({ customers: 2, products: 1, rate_limit_counters: 0, order_items: 0 });
    expect(r.mismatches).toEqual([]);
    expect(r.missingFromDump).toEqual([]);
    expect(r.errors).toEqual([]);
    expect(r.fkViolations).toEqual([]);
  });

  it('flags tables present in the schema but absent from the dump (incomplete backup)', () => {
    const partial = sampleDump().replace(/-- Table: products[\s\S]*?INSERT INTO products[^\n]*\n/, '');
    const r = restoreAndCount(partial, { migrationsDir });
    expect(r.ok).toBe(false);
    expect(r.missingFromDump).toContain('products');
  });

  it('flags FK violations left by the restored data', () => {
    const dump = sampleDump().replace(
      'COMMIT;',
      "INSERT INTO order_items (id,order_id) VALUES ('oi1','missing-order');\nCOMMIT;",
    );
    const r = restoreAndCount(dump, { migrationsDir });
    expect(r.ok).toBe(false);
    expect(r.fkViolations.length).toBeGreaterThan(0);
  });

  it('fails with a clear error when the dump references an unknown table', () => {
    const dump = sampleDump() + "\n-- Table: ghost_table (3 rows)\nDELETE FROM ghost_table;\n";
    const r = restoreAndCount(dump, { migrationsDir });
    expect(r.ok).toBe(false);
    expect(r.errors.some((e) => e.includes('ghost_table'))).toBe(true);
  });
});
