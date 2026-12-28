/**
 * Cloudflare Worker Entry [v6.8D + Master_Prompt v7.0]
 *
 * Composes the Astro SSR fetch handler, the cron handler, the queue
 * handler, and the Durable Object class exports. Per Cloudflare's
 * binding contract, DO classes MUST be exported from the main module
 * so wrangler can wire them into the Workers runtime.
 */
import { default as astroHandler } from "@astrojs/cloudflare/entrypoints/server";
import { dispatchCron } from "./lib/cron-dispatch";
import {
  handlePaymentWebhookBatch,
  handleOrderEmailBatch,
  handleImageProcessingBatch,
  handleFraudAuditBatch,
  handleD1BackupBatch,
  handleCartActivityBatch,
  type PaymentWebhookMessage,
  type OrderEmailMessage,
  type ImageProcessingMessage,
  type FraudAuditMessage,
  type D1BackupMessage,
  type CartActivityMessage,
} from "./queues/consumers";
import { VariantInventoryDO } from "./do/variant-inventory-do";
import { IdempotencyDO } from "./do/idempotency-do";
import { BudgetCounterDO } from "./do/budget-counter-do";
import { CartDO } from "./do/cart-do";
import { DirectCheckoutSessionDO } from "./do/direct-checkout-session-do";
import { ProviderHealthDO } from "./do/provider-health-do";
import { InvoiceCounterDO } from "./do/invoice-counter-do";
import { safeLog } from "./lib/pii-scrubber";
import { generateRandomHex } from "./lib/security";
import { generateStaticPageCSP, generateStaffCSP } from "./lib/security/csp";
import { CSP_SERVED_SCRIPT_HASHES, CSP_SERVED_STYLE_HASHES } from "./generated/csp-served-hashes";
import type { Env } from "./env";

// Required by Cloudflare: DO classes must be top-level exports.
export { VariantInventoryDO, IdempotencyDO, BudgetCounterDO, CartDO, DirectCheckoutSessionDO, ProviderHealthDO, InvoiceCounterDO };

/**
 * Normalize a queue name to its environment-agnostic base by stripping the
 * `-staging` / `-dev` suffix appended in non-production environments.
 * Without this, staging/dev batches fall through to the default case and are
 * acked without being processed, silently dropping webhooks and emails.
 */
function baseQueueName(queue: string): string {
  return queue.replace(/-(staging|dev)$/, "");
}

async function routeQueue(batch: MessageBatch, env: Env): Promise<void> {
  switch (baseQueueName(batch.queue)) {
    case "payment-webhooks":
      await handlePaymentWebhookBatch(batch as MessageBatch<PaymentWebhookMessage>, env);
      break;
    case "order-emails":
      await handleOrderEmailBatch(batch as MessageBatch<OrderEmailMessage>, env);
      break;
    case "image-processing":
      await handleImageProcessingBatch(batch as MessageBatch<ImageProcessingMessage>, env);
      break;
    case "fraud-audit":
      await handleFraudAuditBatch(batch as MessageBatch<FraudAuditMessage>, env);
      break;
    case "d1-backup":
      await handleD1BackupBatch(batch as MessageBatch<D1BackupMessage>, env);
      break;
    case "cart-activity":
      await handleCartActivityBatch(batch as MessageBatch<CartActivityMessage>, env);
      break;
    default:
      safeLog.warn("[queue] Unknown queue", { queue: batch.queue });
      for (const m of batch.messages) m.ack();
  }
}

export default {
  async fetch(request, env, ctx) {
    const handler = (astroHandler as ExportedHandler<Env>).fetch;
    if (!handler) throw new Error("Astro SSR handler does not export fetch");
    const response = await handler.call(astroHandler, request, env, ctx);

    // RT-11: with runWorkerFirst, requests for prerendered pages and static
    // assets reach the worker, but the runtime serves matched assets before
    // Astro's middleware pipeline — so those responses leave without
    // security headers. Attach them here for any response the pipeline did
    // not already cover.
    if (response.headers.has("Content-Security-Policy")) return response;

    const url = new URL(request.url);
    const isStaff = /^\/staff(?:\/|$)/.test(url.pathname) || /^\/api\/staff/.test(url.pathname);
    const scriptHashes = [...CSP_SERVED_SCRIPT_HASHES];
    const styleHashes = [...CSP_SERVED_STYLE_HASHES];
    // Prerendered pages have baked nonces that cannot match a fresh runtime
    // nonce, so the wrapper policy is hash-only (no nonce, no strict-dynamic).
    const csp = isStaff
      ? generateStaffCSP(generateRandomHex(16), false, scriptHashes, styleHashes)
      : generateStaticPageCSP(false, scriptHashes, styleHashes);

    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", csp);
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Frame-Options", "DENY");
    if (url.pathname.startsWith("/_astro/")) {
      headers.set("Cache-Control", "public, max-age=31536000, immutable");
    }

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
  async scheduled(event, env, ctx) {
    safeLog.info("[cron] Triggered", { cron: event.cron });
    ctx.waitUntil(dispatchCron(event.cron, env as unknown as Env));
  },
  async queue(batch, env) {
    await routeQueue(batch, env as unknown as Env);
  },
} satisfies ExportedHandler<Env>;
