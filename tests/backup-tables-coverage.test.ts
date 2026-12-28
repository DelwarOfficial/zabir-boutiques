import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BACKUP_TABLES } from '../src/lib/maintenance/backup';

/**
 * RT-12: a backup that silently omits a production table is a silently
 * incomplete restore point. Every table the migration chain creates must
 * appear in the backup manifest. The final schema is derived by actually
 * replaying the migrations (not by grepping, which would count ALTER-TABLE
 * helper tables like staff_users_new that no longer exist afterwards).
 */
describe('RT-12: backup TABLES covers the full migration schema', () => {
  it('exports BACKUP_TABLES for the coverage check', () => {
    expect(Array.isArray(BACKUP_TABLES)).toBe(true);
    expect(BACKUP_TABLES.length).toBeGreaterThan(40);
  });

  it('every table in the replayed final schema is backed up', () => {
    const dir = resolve('./db/migrations');
    const db = new DatabaseSync(':memory:');
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      db.exec(readFileSync(resolve(dir, file), 'utf8'));
    }
    const rows = db.prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_%' ESCAPE '\\'`,
    ).all() as Array<{ name: string }>;
    // FTS5 shadow tables (products_fts_data/_idx/_docsize/_config) are the
    // engine's internal storage for the products_fts virtual table — they
    // are rebuilt automatically on restore and must NOT be dumped directly.
    const schemaTables = rows.map((r) => r.name).filter((n) => !n.startsWith('products_fts_'));
    const missing = schemaTables.filter((t) => !BACKUP_TABLES.includes(t));
    expect(missing, `tables missing from backup manifest: ${missing.join(', ')}`).toEqual([]);
  });

  it('contains the phase-6 rate_limit_counters table (was silently omitted)', () => {
    expect(BACKUP_TABLES).toContain('rate_limit_counters');
  });

  it('has no duplicate entries in BACKUP_TABLES', () => {
    expect(new Set(BACKUP_TABLES).size).toBe(BACKUP_TABLES.length);
  });
});
