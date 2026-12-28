import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST as consentEndpoint } from '../src/pages/api/me/consent';
import { POST as trackEndpoint } from '../src/pages/api/orders/track';
import { POST as vitalsEndpoint } from '../src/pages/api/analytics/vitals';
import { backupD1ToR2, verifyBackup } from '../src/lib/maintenance/backup';
import { env } from './stubs/cloudflare-workers';

afterEach(() => { for (const k of Object.keys(env as any)) delete (env as any)[k]; });

function recordingDb(firstResult: any = { id: 'o1' }) {
  const runs: Array<{ sql: string; args: any[] }> = [];
  const db: any = {
    prepare(sql: string) {
      const stmt: any = {
        bind(...args: any[]) { stmt._args = args; return stmt; },
        async first() { return firstResult; },
        async all() { return { results: [] }; },
        async run() { runs.push({ sql, args: stmt._args ?? [] }); return { success: true, meta: { changes: 1 } }; },
      };
      return stmt;
    },
    async batch(stmts: any[]) { return Promise.all(stmts.map((s: any) => s.run())); },
  };
  return { db, runs };
}

describe('Phase 3 CRM/consent/tracking/analytics', () => {
  it('consent grant also updates the customers projection', async () => {
    const { db, runs } = recordingDb();
    (env as any).DB = db;
    const req = new Request('http://localhost/api/me/consent', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '01712345678', order_number: 'ZB-1', granted: true }),
    });
    const res = await consentEndpoint({ request: req } as any);
    expect(res.status).toBe(200);
    expect(runs.some(r => r.sql.includes('UPDATE customers SET marketing_consent'))).toBe(true);
  });

  it('order tracking accepts native form-encoded submissions', async () => {
    const { db } = recordingDb({ order_number: 'ZB-1', status: 'shipped', payment_status: 'paid', total_paisa: 1000, created_at: '2026-01-01', updated_at: '2026-01-01' });
    (env as any).DB = db;
    const req = new Request('http://localhost/api/orders/track', {
      method: 'POST',
      body: new URLSearchParams({ phone: '01712345678', order_number: 'ZB-1' }),
    });
    const res = await trackEndpoint({ request: req } as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.order.status).toBe('shipped');
  });

  it('funnel events reach the configured Analytics Engine binding', async () => {
    const writeDataPoint = vi.fn();
    (env as any).DB = {};
    (env as any).ANALYTICS = { writeDataPoint };
    const req = new Request('http://localhost/api/analytics/vitals', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'purchase', value: 100, page: '/checkout' }),
    });
    const res = await vitalsEndpoint({ request: req } as any);
    expect(res.status).toBe(204);
    expect(writeDataPoint).toHaveBeenCalled();
  });

  it('CRM upsert is wired into buy-now, staff orders, and POS invoices', () => {
    const buyNow = readFileSync(resolve('src/pages/api/buy-now/submit.ts'), 'utf8');
    const staffCreate = readFileSync(resolve('src/pages/api/staff/orders/create.ts'), 'utf8');
    const invoices = readFileSync(resolve('src/lib/invoices.ts'), 'utf8');
    const guest = readFileSync(resolve('src/pages/api/checkout.ts'), 'utf8');
    expect(buyNow).toContain('upsertCustomerFromOrder');
    expect(staffCreate).toContain('upsertCustomerFromOrder');
    expect(invoices).toContain('upsertCustomerFromOrder');
    expect(guest).not.toContain('void upsertCustomerFromOrder');
  });

  it('Customer360 notes script builds a valid URL and parses phone safely', () => {
    const page = readFileSync(resolve('src/pages/staff/customers/[phone].astro'), 'utf8');
    expect(page).not.toContain("JSON.parse('{phoneJson}')");
    expect(page).toContain('encodeURIComponent');
  });

  it('PDP reviews render reviewer text via textContent, not innerHTML', () => {
    const pdp = readFileSync(resolve('src/pages/products/[slug].astro'), 'utf8');
    expect(pdp).not.toContain('list.innerHTML = data.reviews.map');
    expect(pdp).toContain('textContent');
  });
});

describe('Phase 3 backup integrity', () => {
  it('backup fails instead of writing when a table cannot be read', async () => {
    const db: any = {
      prepare(sql: string) {
        const stmt: any = {
          bind() { return stmt; },
          async all() {
            if (sql.includes('FROM customers')) throw new Error('no such table: customers');
            return { results: [] };
          },
          async first() { return null; },
          async run() { return { success: true, meta: { changes: 1 } }; },
        };
        return stmt;
      },
    };
    const put = vi.fn(async () => {});
    const backups: any = { put, list: async () => ({ objects: [] }), delete: async () => {} };
    await expect(backupD1ToR2(db, backups, { BACKUP_ENCRYPTION_KEY: 'k', SESSION_SECRET: 's' } as any)).rejects.toThrow(/incomplete/i);
    expect(put).not.toHaveBeenCalled();
  });

  it('backup verification reports failure for a corrupt latest backup', async () => {
    const db: any = {
      prepare() {
        const stmt: any = {
          bind() { return stmt; },
          async run() { return { success: true, meta: { changes: 1 } }; },
          async first() { return null; },
          async all() { return { results: [] }; },
        };
        return stmt;
      },
    };
    const backups: any = {
      list: async () => ({ objects: [{ key: 'backups/d1-x.sql.enc', uploaded: new Date() }] }),
      get: async () => ({ arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer, customMetadata: {} }),
    };
    const result = await verifyBackup(db, backups, { BACKUP_ENCRYPTION_KEY: 'k', SESSION_SECRET: 's' } as any);
    expect(result.ok).toBe(false);
  });
});
