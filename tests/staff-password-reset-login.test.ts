/**
 * Staff password reset → login chain.
 *
 * Regression for the bug where a weak password's policy rejection came
 * back as 400, which the reset page treated as "invalid token": the form
 * hid, the success/error blocks both showed, the user believed the reset
 * worked, but no password was set and the next login failed. The policy
 * rejection is now 422 + code "password_policy", leaves the token
 * unconsumed, and the page keeps the form so the password can be fixed.
 *
 * Database: fresh in-memory SQLite with ALL migrations replayed in order;
 * auth runs the real PBKDF2 + pepper and session-token hashing paths.
 */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from './stubs/cloudflare-workers';
import { hashPassword } from '../src/lib/password';

vi.mock('../src/lib/email', () => ({
  sendPasswordResetEmail: vi.fn(async () => ({ ok: false, error: 'mock' })),
}));

class Statement {
  values: any[] = [];
  constructor(public db: SqlD1, public sql: string) {}
  bind(...values: any[]) { this.values = values; return this; }
  execute() {
    const stmt = this.db.sqlite.prepare(this.sql);
    // Numbered (?1) placeholders take a named map; anonymous (?) take
    // spread positional values (node:sqlite reads an array as named).
    const anonymous = /\?(?!\d)/.test(this.sql) && !/\?\d/.test(this.sql);
    const isRead = /^\s*(SELECT|PRAGMA)\b/i.test(this.sql);
    if (anonymous) return isRead ? stmt.all(...this.values) : stmt.run(...this.values);
    const args: Record<string, any> = Object.fromEntries(this.values.map((v, i) => [String(i + 1), v]));
    return isRead ? stmt.all(args) : stmt.run(args);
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
      const out = statements.map((s) => {
        const r = (s as any).execute() as any;
        return { success: true, meta: { changes: Number(r?.changes ?? 0) } };
      });
      this.sqlite.exec('COMMIT');
      return out;
    } catch (e) {
      this.sqlite.exec('ROLLBACK');
      throw e;
    }
  }
}

const PEPPER = 'reset-test-pepper';
const SESSION_SECRET = 'reset-test-session-secret';
const OLD_PASSWORD = 'OldPass123!';
const NEW_PASSWORD = 'NewPass2026!';

function buildDb(): SqlD1 {
  const db = new SqlD1();
  const dir = resolve('./db/migrations');
  for (const file of readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort()) {
    db.sqlite.exec(readFileSync(resolve(dir, file), 'utf8'));
  }
  return db;
}

function ctx(method: string, path: string, body?: unknown) {
  return {
    request: new Request(`https://localhost${path}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
    params: {},
  } as any;
}

let db: SqlD1;

beforeEach(async () => {
  db = buildDb();
  const salt = '0123456789abcdef0123456789abcdef';
  const hash = await hashPassword(OLD_PASSWORD, salt, PEPPER);
  db.sqlite.prepare(
    `INSERT INTO staff_users (id, email, password_hash, password_salt, full_name, role, is_active, created_at, updated_at)
     VALUES ('staff-1', 'admin@zabirboutiques.com', ?, ?, 'Admin User', 'super_admin', 1, datetime('now'), datetime('now'))`
  ).run(hash, salt);

  for (const k of Object.keys(env as any)) delete (env as any)[k];
  (env as any).DB = db;
  (env as any).PASSWORD_PEPPER = PEPPER;
  (env as any).SESSION_SECRET = SESSION_SECRET;
  (env as any).PUBLIC_SITE_URL = 'https://localhost';
  vi.clearAllMocks();
});

afterEach(() => {
  for (const k of Object.keys(env as any)) delete (env as any)[k];
});

import { POST as forgot } from '../src/pages/api/staff/forgot-password';
import { POST as reset } from '../src/pages/api/staff/reset-password';
import { POST as login } from '../src/pages/api/staff/login';
import { sendPasswordResetEmail } from '../src/lib/email';

async function requestResetToken(): Promise<string> {
  const res = await forgot(ctx('POST', '/api/staff/forgot-password', { identifier: 'admin@zabirboutiques.com' }));
  expect(res.status).toBe(200);
  const call = (sendPasswordResetEmail as any).mock.calls.at(-1);
  const link = call[1].resetLink as string;
  return new URL(link).searchParams.get('token')!;
}

async function loginWith(password: string): Promise<Response> {
  return login(ctx('POST', '/api/staff/login', { identifier: 'admin@zabirboutiques.com', password }));
}

describe('staff password reset → login', () => {
  it('forgot → emailed token → reset → login with the new password succeeds', async () => {
    const token = await requestResetToken();
    expect(token).toBeTruthy();

    const res = await reset(ctx('POST', '/api/staff/reset-password', { token, password: NEW_PASSWORD }));
    expect(res.status).toBe(200);

    const used = db.sqlite.prepare('SELECT used_at FROM password_reset_tokens').all() as any[];
    expect(used).toHaveLength(1);
    expect(used[0].used_at).not.toBeNull();

    const ok = await loginWith(NEW_PASSWORD);
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.csrf_token).toBeTruthy();
  });

  it('a weak password is a 422 policy error that leaves the token usable', async () => {
    const token = await requestResetToken();

    const weak = await reset(ctx('POST', '/api/staff/reset-password', { token, password: 'weakpassword' }));
    expect(weak.status).toBe(422);
    const weakBody = await weak.json();
    expect(weakBody.code).toBe('password_policy');
    expect(weakBody.error).toMatch(/uppercase|number|special|characters/);

    // Token unconsumed, password unchanged.
    const row = db.sqlite.prepare('SELECT used_at FROM password_reset_tokens').get() as any;
    expect(row.used_at).toBeNull();
    const oldStill = await loginWith(OLD_PASSWORD);
    expect(oldStill.status).toBe(200);

    // Same token, compliant password → works.
    const good = await reset(ctx('POST', '/api/staff/reset-password', { token, password: NEW_PASSWORD }));
    expect(good.status).toBe(200);
    const ok = await loginWith(NEW_PASSWORD);
    expect(ok.status).toBe(200);
  });

  it('a consumed token cannot be replayed', async () => {
    const token = await requestResetToken();
    expect((await reset(ctx('POST', '/api/staff/reset-password', { token, password: NEW_PASSWORD }))).status).toBe(200);
    const replay = await reset(ctx('POST', '/api/staff/reset-password', { token, password: 'Another2026!' }));
    expect(replay.status).toBe(400);
  });
});
