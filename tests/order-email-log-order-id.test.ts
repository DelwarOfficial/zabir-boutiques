import { describe, it, expect, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MIGRATIONS = resolve('./db/migrations');

// The same D1-like wrapper order-email-idempotency.test.ts uses, over a real
// SQLite database with foreign keys enforced, as D1 enforces them.
class Stmt {
  private bound: unknown[] = [];
  constructor(private db: DatabaseSync, private sql: string) {}
  bind(...values: unknown[]) { this.bound = values; return this; }
  private rows(): any[] { const raw = (this.db.prepare(this.sql) as any).all(...this.bound); return Array.isArray(raw) ? raw : []; }
  async first<T>(): Promise<T | null> { return (this.rows()[0] ?? null) as T | null; }
  async all<T>(): Promise<{ results: T[] }> { return { results: this.rows() as T[] }; }
  async run(): Promise<{ meta: { changes: number } }> {
    const res = (this.db.prepare(this.sql) as any).run(...this.bound);
    return { meta: { changes: Number((res as any)?.changes ?? 0) } };
  }
}
class D1Like {
  constructor(private db: DatabaseSync) {}
  prepare(sql: string) { return new Stmt(this.db, sql); }
}

function buildDb(): DatabaseSync {
  const raw = new DatabaseSync(':memory:');
  for (const file of ['0001_initial_v6_8a_schema.sql', '0011_master_prompt_v7_gaps.sql', '0052_orders_add_email.sql', '0061_email_log_provider.sql']) {
    raw.exec(readFileSync(resolve(MIGRATIONS, file), 'utf8'));
  }
  raw.exec('PRAGMA foreign_keys = ON');
  raw.exec(`
    INSERT INTO orders (id, order_number, phone, name, address, subtotal_paisa, delivery_paisa, discount_paisa, total_paisa, payment_method, payment_status, fraud_decision, status, advance_paisa, balance_paisa, email, created_at, updated_at)
    VALUES ('o1','ORD-1','+8801700000000','N','A',1000,0,0,1000,'cod','created','review','staff_confirmed',0,1000,'customer@example.com','2026-01-01','2026-01-01');
  `);
  return raw;
}

// Only the mail provider is replaced; the real logging code runs.
function providerThatDelivers() {
  return { sendEmail: async () => ({ accepted: true, provider: 'resend', status: 'sent', provider_message_id: 'msg_1' }) };
}

describe('order emails are recorded against the order they belong to', () => {
  it('sendTransactionalEmail records the order id, which email_log.order_id refers to, and not the order number', async () => {
    vi.resetModules();
    vi.doMock('../src/lib/integrations/email', () => ({ getEmailProvider: () => providerThatDelivers() }));
    const { sendTransactionalEmail } = await import('../src/lib/email');

    const raw = buildDb();
    const env = { DB: new D1Like(raw) as unknown as D1Database };
    const order = { id: 'o1', order_number: 'ORD-1', name: 'N', phone: '+8801700000000', address: 'A', total_paisa: 1000, payment_method: 'cod' };

    const result = await sendTransactionalEmail(env as any, 'customer@example.com', 'order_confirmed', order as any);

    expect(result.ok).toBe(true);
    const rows = raw.prepare(`SELECT order_id, status FROM email_log WHERE email_type = 'order_confirmed'`).all() as any[];
    expect(rows).toHaveLength(1);
    expect(rows[0].order_id).toBe('o1');
    expect(rows[0].status).toBe('sent');
  });

  it('the order-email consumer records the send and acks the message instead of retrying it', async () => {
    vi.resetModules();
    vi.doMock('../src/lib/integrations/email', () => ({ getEmailProvider: () => providerThatDelivers() }));
    const { handleOrderEmailBatch } = await import('../src/queues/consumers');

    const raw = buildDb();
    const env = { DB: new D1Like(raw) as unknown as D1Database };
    const m = { body: { orderId: 'o1', emailType: 'order_confirmed' }, ack: vi.fn(), retry: vi.fn() };

    await handleOrderEmailBatch({ messages: [m] } as any, env as any);

    expect(m.ack).toHaveBeenCalledTimes(1);
    expect(m.retry).not.toHaveBeenCalled();
    const row = raw.prepare(`SELECT status FROM email_log WHERE id = 'email:o1:order_confirmed'`).get() as any;
    expect(row.status).toBe('sent');
  });
});
