import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from '../src/middleware';
import { env } from './stubs/cloudflare-workers';

afterEach(() => { for (const k of Object.keys(env as any)) delete (env as any)[k]; });

function buildDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(resolve('./db/migrations/0077_rate_limit_counters.sql'), 'utf8'));
  const db: any = {
    prepare(sql: string) {
      const stmt: any = {
        bind(...args: any[]) { stmt._args = args; return stmt; },
        execute() {
          const prepared = sqlite.prepare(sql);
          const args: Record<string, any> = Object.fromEntries((stmt._args ?? []).map((v: any, i: number) => [String(i + 1), v]));
          // RETURNING statements are data-returning for D1's .first() even
          // though they are INSERTs syntactically.
          return /^\s*SELECT\b/i.test(sql) || /\bRETURNING\b/i.test(sql) ? prepared.all(args) : prepared.run(args);
        },
        async first() { return (this.execute() as any[])[0] ?? null; },
        async all() { return { results: this.execute(), success: true }; },
        async run() { const r = this.execute() as any; return { success: true, meta: { changes: Number(r?.changes ?? 0) } }; },
      };
      return stmt;
    },
  };
  return { sqlite, db };
}

function checkoutRequest() {
  return {
    request: new Request('http://localhost:4321/api/checkout', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.7' },
    }),
    locals: {},
  } as any;
}
const next = async () => new Response('ok');

describe('Phase 6 atomic rate-limit counters (RT-27)', () => {
  it('critical route rate limits with D1 counter even without CACHE binding', async () => {
    const { db, sqlite } = buildDb();
    (env as any).DB = db;
    delete (env as any).CACHE;

    let limited = 0;
    for (let i = 0; i < 25; i++) {
      const res = await onRequest(checkoutRequest(), next);
      if (res.status === 429) limited++;
    }
    // Every request must have been counted exactly once.
    expect(sqlite.prepare('SELECT COALESCE(SUM(count), 0) AS t FROM rate_limit_counters').get()).toMatchObject({ t: 25 });
    // checkout limit is 20/min — requests 21..25 must be 429.
    expect(limited).toBe(5);
  });

  it('parallel bursts do not lose increments (atomic count = requests)', async () => {
    const { db, sqlite } = buildDb();
    (env as any).DB = db;
    delete (env as any).CACHE;

    await Promise.all(Array.from({ length: 10 }, () => onRequest(checkoutRequest(), next)));
    const row = sqlite.prepare('SELECT SUM(count) AS total, COUNT(*) AS rows FROM rate_limit_counters').get() as any;
    expect(row.total).toBe(10);
    expect(row.rows).toBe(1);
  });
});
