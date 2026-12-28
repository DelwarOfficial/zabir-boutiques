/**
 * Checkout Idempotency [v6.8A]
 * Prevents duplicate checkout retries using idempotency keys.
 *
 * Lifecycle:
 *   1. claimIdempotency  -> row created with status='processing'
 *   2. recordOrderInProgress -> order_id written to the processing row so a
 *      worker retry can find the order and return the same response.
 *   3. completeIdempotency   -> row finalized to 'complete' with response body.
 *   4. failIdempotency       -> row finalized to 'failed' (re-submit allowed).
 */
import { nowSql } from './dates';

export type IdempotencyStatus = 'processing' | 'complete' | 'failed';

/** Canonical SHA-256 of a checkout payload (RT-18: key reuse with a changed
 *  payload must be rejected, not replayed). Object keys sorted recursively. */
export async function hashIdempotencyPayload(payload: unknown): Promise<string> {
  const canonical = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canonical);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map(k => [k, canonical((v as Record<string, unknown>)[k])]));
    }
    return v;
  };
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(canonical(payload))));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export async function checkIdempotency(
  db: D1Database,
  key: string
): Promise<{ exists: true; status: IdempotencyStatus; responseBody: string | null; orderId: string | null; payloadHash: string | null } | { exists: false }> {
  let row: { status: IdempotencyStatus; response_body: string | null; order_id: string | null; expires_at: string; payload_hash?: string | null } | null = null;
  try {
    row = await db.prepare(
      `SELECT status, response_body, order_id, expires_at, payload_hash FROM checkout_idempotency WHERE idempotency_key = ?1`
    ).bind(key).first();
  } catch {
    // Pre-0076 schemas (older test fixtures) have no payload_hash column.
    row = await db.prepare(
      `SELECT status, response_body, order_id, expires_at FROM checkout_idempotency WHERE idempotency_key = ?1`
    ).bind(key).first();
  }

  if (!row) return { exists: false };

  const now = nowSql();
  if (row.expires_at < now) return { exists: false };

  return { exists: true, status: row.status, responseBody: row.response_body, orderId: row.order_id, payloadHash: row.payload_hash ?? null };
}

export async function claimIdempotency(
  db: D1Database,
  key: string,
  now: string,
  payloadHash?: string
): Promise<boolean> {
  const expiresAt = nowSql(new Date(Date.now() + 30 * 60 * 1000));
  try {
    // T-27 stuck-claim fix: idempotency_key is the PRIMARY KEY, so a bare
    // INSERT collides forever on a row stuck in 'processing' (Worker died
    // between claim and complete/fail) even after checkIdempotency starts
    // treating it as expired and gone. Delete the stale row first — guarded
    // so a still-live claim from another in-flight request is never
    // touched, only one that is genuinely past its own expires_at.
    // Phase 5: a 'failed' row is also resubmittable — the 402→partial_prepay
    // retry reuses the same client key with a changed payload, and the
    // previous attempt already released every side effect.
    await db.prepare(
      `DELETE FROM checkout_idempotency WHERE idempotency_key = ?1 AND (expires_at < ?2 OR status = 'failed')`
    ).bind(key, now).run();
    try {
      await db.prepare(
        `INSERT INTO checkout_idempotency (idempotency_key, status, created_at, expires_at, payload_hash)
         VALUES (?1, 'processing', ?2, ?3, ?4)`
      ).bind(key, now, expiresAt, payloadHash ?? null).run();
    } catch {
      // Pre-0076 schema fallback (older fixtures): insert without the column.
      await db.prepare(
        `INSERT INTO checkout_idempotency (idempotency_key, status, created_at, expires_at)
         VALUES (?1, 'processing', ?2, ?3)`
      ).bind(key, now, expiresAt).run();
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Persist the order_id into the in-flight `processing` row so a worker
 * retry (after a crash between order insert and the 200 response) can
 * reconstruct the success response without a duplicate order.
 */
export async function recordOrderInProgress(
  db: D1Database,
  key: string,
  orderId: string
): Promise<void> {
  await db.prepare(
    `UPDATE checkout_idempotency SET order_id = ?2 WHERE idempotency_key = ?1`
  ).bind(key, orderId).run();
}

export async function completeIdempotency(
  db: D1Database,
  key: string,
  orderId: string,
  responseBody: string
): Promise<void> {
  // RT-18: completed keys replay for 24h (lost-response retries), while
  // processing claims expire in 30m so a crashed attempt cannot lock the
  // key for a day. DO TTLs mirror this split.
  const expiresAt = nowSql(new Date(Date.now() + 24 * 60 * 60 * 1000));
  await db.prepare(
    `UPDATE checkout_idempotency SET status = 'complete', order_id = ?2, response_body = ?3, expires_at = ?4
     WHERE idempotency_key = ?1`
  ).bind(key, orderId, responseBody, expiresAt).run();
}

export async function failIdempotency(db: D1Database, key: string): Promise<void> {
  await db.prepare(
    `UPDATE checkout_idempotency SET status = 'failed' WHERE idempotency_key = ?1`
  ).bind(key).run();
}
