import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claimIdempotency, checkIdempotency, failIdempotency, completeIdempotency, hashIdempotencyPayload } from '../src/lib/idempotency';
import { nowSql } from '../src/lib/dates';

class Statement {
  values: any[] = [];
  constructor(public db: any, public sql: string) {}
  bind(...values: any[]) { this.values = values; return this; }
  execute() {
    const stmt = this.db.sqlite.prepare(this.sql);
    const args: Record<string, any> = Object.fromEntries(this.values.map((v, i) => [String(i + 1), v]));
    return /^\s*SELECT\b/i.test(this.sql) ? stmt.all(args) : stmt.run(args);
  }
  async first() { return (this.execute() as any[])[0] ?? null; }
  async all() { return { results: this.execute(), success: true }; }
  async run() { const r = this.execute() as any; return { success: true, meta: { changes: Number(r?.changes ?? 0) } }; }
}
class SqlD1 {
  sqlite = new DatabaseSync(':memory:');
  prepare(sql: string) { return new Statement(this, sql); }
  async batch(statements: Statement[]) {
    this.sqlite.exec('BEGIN');
    try {
      const out = statements.map(s => { const r = (s as any).execute() as any; return { success: true, meta: { changes: Number(r?.changes ?? 0) } }; });
      this.sqlite.exec('COMMIT');
      return out;
    } catch (e) { this.sqlite.exec('ROLLBACK'); throw e; }
  }
}

function db() {
  const d = new SqlD1();
  d.sqlite.exec(readFileSync(resolve('./db/migrations/0001_initial_v6_8a_schema.sql'), 'utf8'));
  d.sqlite.exec(readFileSync(resolve('./db/migrations/0076_idempotency_payload_hash.sql'), 'utf8'));
  return d;
}
const now = nowSql();

describe('Phase 5 idempotency resubmission', () => {
  it('a failed claim can be re-claimed with a different payload (402 -> partial_prepay retry)', async () => {
    const d = db();
    const hash1 = await hashIdempotencyPayload({ payment_method: 'cod' });
    const hash2 = await hashIdempotencyPayload({ payment_method: 'partial_prepay' });
    expect(await claimIdempotency(d as any, 'key-1', now, hash1)).toBe(true);
    await failIdempotency(d as any, 'key-1');
    // Retry after failure with a changed payload must succeed, not 202/mismatch.
    expect(await claimIdempotency(d as any, 'key-1', now, hash2)).toBe(true);
    const row = d.sqlite.prepare('SELECT status, payload_hash FROM checkout_idempotency WHERE idempotency_key = ?').get('key-1') as any;
    expect(row.status).toBe('processing');
    expect(row.payload_hash).toBe(hash2);
  });

  it('checkIdempotency does not flag payload mismatch on a failed row', async () => {
    const d = db();
    const hash1 = await hashIdempotencyPayload({ a: 1 });
    await claimIdempotency(d as any, 'key-2', now, hash1);
    await failIdempotency(d as any, 'key-2');
    const existing = await checkIdempotency(d as any, 'key-2');
    expect(existing.exists).toBe(true);
    expect(existing.status).toBe('failed');
  });

  it('completed claim replays and ignores payload mismatch only for failed rows', async () => {
    const d = db();
    const hash1 = await hashIdempotencyPayload({ a: 1 });
    await claimIdempotency(d as any, 'key-3', now, hash1);
    await completeIdempotency(d as any, 'key-3', 'order-1', '{}');
    const existing = await checkIdempotency(d as any, 'key-3');
    expect(existing).toMatchObject({ exists: true, status: 'complete', payloadHash: hash1 });
  });
});
