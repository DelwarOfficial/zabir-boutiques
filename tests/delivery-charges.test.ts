import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { DELIVERY_CHARGE_PAISA } from '../src/lib/delivery-charges';
import { PUBLIC_SETTINGS_DEFAULTS } from '../src/lib/public-settings';
import { calculateDeliveryPaisa } from '../src/lib/checkout-pricing';

/**
 * Delivery charges, confirmed by the owner on 2026-12-28: ৳70 inside Dhaka
 * and ৳120 outside. Money is counted in integer paisa, so they are 7000 and
 * 12000 in the database and the code. Migration 0037 once seeded 70 and 150
 * under the keys named "_paisa", which the server read as under one taka.
 *
 * The runner does not record V8 migrations in schema_migrations, so it applies
 * migration 0079 on every run. The migration is therefore written to be safe
 * to repeat: it corrects the two seeded mistakes and nothing else.
 */
const read = (path: string) => readFileSync(path, 'utf8');
const MIGRATION = read('db/migrations/0079_delivery_charges.sql');
const ROLLBACK = read('db/migrations/rollback/0079_rollback_delivery_charges.sql');
const INSIDE = 'delivery_inside_dhaka_paisa';
const OUTSIDE = 'delivery_outside_dhaka_paisa';

// The columns migrations write to; the rest of the real table does not matter here.
const SCHEMA = `CREATE TABLE site_settings (
  key TEXT PRIMARY KEY, value TEXT, type TEXT, label TEXT, description TEXT,
  group_name TEXT, sort_order INTEGER, created_at TEXT, updated_at TEXT)`;
// What migration 0037 put on every database made from these migrations.
const SEED_0037 = `INSERT INTO site_settings (key, value) VALUES ('${INSIDE}', '70'), ('${OUTSIDE}', '150')`;

function values(db: DatabaseSync) {
  const read = (key: string) => (db.prepare('SELECT value FROM site_settings WHERE key = ?').get(key) as { value: string }).value;
  return { inside: read(INSIDE), outside: read(OUTSIDE) };
}

function settings() {
  const rows = new Map<string, string>();
  return {
    put: (key: string, value: string) => rows.set(key, value),
    prepare: (_sql: string) => ({
      bind: (...args: string[]) => ({
        async first() { return rows.has(args[0]) ? { value: rows.get(args[0]) } : null; },
      }),
    }),
  } as unknown as D1Database;
}

describe('the delivery charges the owner confirmed', () => {
  it('are ৳70 inside Dhaka and ৳120 outside, in paisa', () => {
    expect(DELIVERY_CHARGE_PAISA).toEqual({ inside: 7000, outside: 12000 });
    expect(PUBLIC_SETTINGS_DEFAULTS[INSIDE]).toBe('7000');
    expect(PUBLIC_SETTINGS_DEFAULTS[OUTSIDE]).toBe('12000');
  });

  it('are what the server charges when a setting is missing or unreadable', async () => {
    const db = settings();
    expect(await calculateDeliveryPaisa(db, 'inside Dhaka', 10000)).toBe(7000);
    expect(await calculateDeliveryPaisa(db, 'Chittagong', 10000)).toBe(12000);
    db.put(OUTSIDE, 'not-a-number');
    expect(await calculateDeliveryPaisa(db, 'Chittagong', 10000)).toBe(12000);
    db.put(INSIDE, '12000');
    expect(await calculateDeliveryPaisa(db, 'inside Dhaka', 10000)).toBe(12000);
  });
});

describe('migration 0079', () => {
  it('corrects the 0037 seed on a database that holds it, and the rollback restores it', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(SCHEMA);
    db.exec(SEED_0037);
    expect(values(db)).toEqual({ inside: '70', outside: '150' });

    db.exec(MIGRATION);
    expect(values(db)).toEqual({ inside: '7000', outside: '12000' });

    db.exec(ROLLBACK);
    expect(values(db)).toEqual({ inside: '70', outside: '150' });

    db.exec(MIGRATION);
    expect(values(db)).toEqual({ inside: '7000', outside: '12000' });
  });

  it('creates both settings on a database where they are missing, and can be run twice', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(SCHEMA);
    db.exec(MIGRATION);
    db.exec(MIGRATION);
    const count = (db.prepare('SELECT COUNT(*) AS n FROM site_settings').get() as { n: number }).n;
    expect(count).toBe(2);
    expect(values(db)).toEqual({ inside: '7000', outside: '12000' });
  });

  it('leaves a charge that is not the old seed, so a change made later in the settings panel survives', () => {
    // V8 migrations are not written to schema_migrations, so the runner applies this file on
    // every run. A value that is not one of the two seeded mistakes is a decision somebody
    // made, and it is kept.
    const db = new DatabaseSync(':memory:');
    db.exec(SCHEMA);
    db.exec(SEED_0037);
    db.exec(`UPDATE site_settings SET value = '9000' WHERE key = '${OUTSIDE}'`);
    db.exec(MIGRATION);
    expect(values(db)).toEqual({ inside: '7000', outside: '9000' });
  });

  it('changes a value only once: after a later edit, running it again keeps the edit', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(SCHEMA);
    db.exec(MIGRATION);
    db.exec(`UPDATE site_settings SET value = '8000' WHERE key = '${INSIDE}'`);
    db.exec(MIGRATION);
    expect(values(db)).toEqual({ inside: '8000', outside: '12000' });
  });

  it('only touches the two delivery keys', () => {
    expect(MIGRATION.match(/delivery_(inside|outside)_dhaka_paisa/g)?.length).toBeGreaterThan(0);
    expect(MIGRATION).not.toMatch(/free_delivery_threshold|store\.phone|DELETE|DROP/);
    expect(ROLLBACK).not.toMatch(/DELETE|DROP/);
  });
});
