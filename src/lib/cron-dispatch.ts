/**
 * Scheduled Jobs and Cron Dispatch [v6.8D + Master_Prompt v7.0 §2.4, §2.5]
 *
 * Job                                          | Frequency              | Purpose
 * Stock cleanup (10 min TTL)                   | Hourly                 | Release expired reservations
 * Partial-prepay sweeper                        | Every 5 min            | Cancel partially_paid orders > 24h
 * Payment reconciliation                        | Every 15 min           | Fix or auto-cancel stale pending payments
 * Session cleanup                                | Hourly                 | Revoke sessions past absolute expiry
 * AI content budget reset                       | Daily 00:00 UTC        | Daily AI generation cap
 * Inventory reconciliation                      | Daily 03:00 UTC       | Detect drift > 2 units; alert
 * Session / Idempotency cleanup                 | Daily 03:00 UTC        | Mirror to cron entrypoint
 * Audit integrity check + checkpoint            | Daily 03:00 UTC        | Hash-chain verification
 * Tinify retry                                   | Daily 03:00 UTC        | Re-compress any uncompressed images
 * D1 backup to R2 (d1-backup queue)             | Hourly                 | DR backup via queue consumer (INV-4)
 * CSRF signing key rotation                      | Daily 03:00 UTC        | Rotates every 30 days (K-36); daily call is a gated no-op otherwise
 * Customer deletion processing                   | Daily 03:00 UTC        | Anonymize requests whose 30-day window elapsed, no active hold (N-12)
 * Sitemap generation                            | Daily 02:00 UTC        | sitemap.xml to R2
 * Backup verification on staging                | Weekly Sun 09:00 UTC   | Restore test
 * Monthly archive                                | 1st of month 05:00 UTC | Archive old events to R2
 *
 * GUARDRAIL: Never import runtime cron jobs from root scripts/.
 * Runtime maintenance code lives under src/lib/maintenance/.
 */
import type { Env } from "../env";
import { nowSql } from "./dates";

type CronHandler = (env: Env) => Promise<void>;

export const CRON_HANDLERS: Record<string, CronHandler> = {
  // Every 5 min — partial-prepay sweeper.
  "*/5 * * * *": async (env) => {
    const { sweepStalePartialPrepayOrders } = await import('./maintenance/partial-prepay');
    await sweepStalePartialPrepayOrders(env.DB);
  },
  // Every 15 min — payment reconciliation + abandoned cart scan.
  "*/15 * * * *": async (env) => {
    const { reconcilePendingPayments } = await import('./maintenance/reconciliation');
    const { scanAbandonedCarts } = await import('./maintenance/abandoned-cart');
    await reconcilePendingPayments(env);
    await scanAbandonedCarts(env as unknown as { DB: D1Database; ORDER_EMAILS?: Queue });
  },
  // Hourly — runs hourly, daily, 6-hourly, weekly, and monthly jobs dynamically based on UTC time.
  "0 * * * *": async (env) => {
    const { cleanExpiredReservations } = await import('./inventory');
    const { cleanExpiredSessions } = await import('./sessions');
    await cleanExpiredReservations(env, 200);
    await cleanExpiredSessions(env.DB);

    const now = new Date();
    const utcHour = now.getUTCHours();
    const utcDayOfWeek = now.getUTCDay(); // 0 = Sunday
    const utcDayOfMonth = now.getUTCDate();

    // Daily 00:00 UTC — AI daily budget reset.
    if (utcHour === 0) {
      const cache = (env as unknown as { CACHE?: KVNamespace }).CACHE;
      if (cache) await cache.delete("AI_DAILY_USAGE_COUNT");
    }

    // Daily 02:00 UTC — sitemap generation.
    if (utcHour === 2) {
      const { generateSitemap } = await import('./maintenance/sitemap');
      await generateSitemap(env.DB, (env as unknown as { MEDIA?: R2Bucket }).MEDIA);
    }

    // Daily 03:00 UTC — daily maintenance (sessions + idempotency + inventory reconcile + audit).
    if (utcHour === 3) {
      const { cleanExpiredSessions: cleanSessionsDaily } = await import('./sessions');
      const { retryUncompressedImages } = await import('./tinify');
      const { cleanExpiredIdempotencyKeys } = await import('./maintenance/idempotency');
      const { recordAuditIntegrityCheck } = await import('./audit');
      const { reconcileInventory } = await import('./maintenance/inventory-reconcile');
      await cleanSessionsDaily(env.DB);
      await retryUncompressedImages(env.DB, (env as unknown as { MEDIA: R2Bucket; TINIFY_API_KEY: string }).MEDIA, (env as unknown as { MEDIA: R2Bucket; TINIFY_API_KEY: string }).TINIFY_API_KEY);
      await cleanExpiredIdempotencyKeys(env.DB);
      // K-31: recordAuditIntegrityCheck now checkpoints incrementally at
      // what it actually verified (see verifyAuditChainIncremental) — a
      // separate writeAuditCheckpoint(head) call here would overwrite that
      // with an unverified pointer whenever the log grows past the limit.
      await recordAuditIntegrityCheck(env.DB);
      await reconcileInventory(env.DB, env as unknown as { VARIANT_INVENTORY_DO?: DurableObjectNamespace; ANALYTICS?: AnalyticsEngineDataset });

      // N-12: process customer deletion requests whose 30-day window has
      // elapsed (and re-check anything previously held).
      const { processPendingDeletions } = await import('./customer-deletion');
      await processPendingDeletions(env.DB, nowSql());

      // RT-27: drop expired rate-limit counter windows so the table stays
      // proportional to recent traffic.
      await env.DB.prepare(
        `DELETE FROM rate_limit_counters WHERE updated_at < datetime('now', '-1 day')`,
      ).run().catch(async (err) => {
        const { safeLog } = await import('./pii-scrubber');
        safeLog.warn('[cron] rate-limit counter cleanup failed', { error: err instanceof Error ? err.message : String(err) });
      });

      // K-36: was never wired to any cron at all. rotateCsrfKey() is a
      // safe daily call — it internally gates on a 30-day interval via
      // site_settings and no-ops otherwise.
      const { rotateCsrfKey } = await import('./maintenance/csrf-rotation');
      await rotateCsrfKey(env as unknown as { DB: D1Database; SESSION_SECRET: string });
    }

    // INV-4: hourly D1 backup via queue (was every 6 hours — a D1 disaster
    // during that window meant up to 6h of orders/payments unrecoverable
    // from R2). This block already runs on the hourly `0 * * * *` trigger,
    // so no schedule change is needed, just no longer gating on utcHour % 6.
    {
      const { enqueueD1Backup } = await import('./queue-publisher');
      await enqueueD1Backup(env as unknown as { D1_BACKUP?: Queue }, nowSql());
    }

    // Weekly Sun 09:00 UTC — backup verification + restore drill.
    if (utcHour === 9 && utcDayOfWeek === 0) {
      const { verifyBackup } = await import('./maintenance/backup');
      const e = env as unknown as { BACKUPS?: R2Bucket; BACKUP_ENCRYPTION_KEY?: string; SESSION_SECRET?: string };
      await verifyBackup(env.DB, e.BACKUPS, e);

      // T-28: the D1 row-count drill above proves nothing about Durable
      // Object state, which a real restore leaves untouched (rolled-back
      // D1 vs. stale DO counters). Read-only — flags drift, does not
      // auto-correct. restoreParity() is the separate, deliberate recovery
      // action run manually as part of an actual restore procedure.
      const { checkDoD1Parity } = await import('./maintenance/dr-parity');
      await checkDoD1Parity(env as unknown as { DB: D1Database; VARIANT_INVENTORY_DO?: DurableObjectNamespace });
    }

    // Monthly 1st 05:00 UTC — archive old events to R2.
    if (utcHour === 5 && utcDayOfMonth === 1) {
      const { archiveOldEvents } = await import('./maintenance/archive');
      const e = env as unknown as { BACKUPS: R2Bucket; AUDIT_LEDGER_SECRET?: string; BACKUP_ENCRYPTION_KEY?: string };
      await archiveOldEvents(env.DB, e.BACKUPS, e.AUDIT_LEDGER_SECRET, e.BACKUP_ENCRYPTION_KEY);
    }
  },
};

export async function dispatchCron(cron: string, env: Env): Promise<void> {
  const handler = CRON_HANDLERS[cron];
  if (!handler) {
    const { safeLog } = await import('./pii-scrubber');
    safeLog.error(`[cron] No handler registered for expression`, { cron });
    return;
  }
  await handler(env);
}
