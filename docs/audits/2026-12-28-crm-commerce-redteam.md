# Zabir Boutiques CRM + Commerce REDTEAM Audit

**Date:** 2026-12-28  
**Branch audited:** `ui/mobile-phase4` at `6dbee8ee1258e4c4e9eb191657bb48a9ba432d`  
**Mode:** Audit only. No application fixes, commits, pushes, deploys, migrations, real orders, payments, OTP/email sends, or production writes were performed.

## 1. Executive verdict

### NOT READY — production-audit score 46/100

The baseline is unusually green: 1,037 tests pass, TypeScript passes, and an isolated snapshot-skip build passes. That does **not** make the commerce paths safe. Targeted adversarial checks confirmed reachable defects that can:

- double-consume a reservation on duplicate verified-payment delivery;
- mark an order paid/confirmed after the inventory deduction was rejected;
- lose or misapply partial-prepayment refunds;
- accept the staff-only `in_store` payment exemption from the public checkout parser;
- offer fabricated PDP variants that cannot be ordered;
- link the live featured product to a production PDP that returns 404;
- claim OTP delivery when no SMS/provider call exists in the send path;
- inject reviewer-controlled HTML into public PDPs that currently have no production CSP;
- report backup success while omitting newer business tables and never executing a restore.

No P0 is confirmed from the evidence collected. Several P1 defects are nevertheless release-blocking for prepaid/online commerce and for treating the current catalog/CRM/backup state as authoritative.

## 2. Top business risks

1. **Payment/stock integrity is not atomic in the way the comments claim.** D1 `batch(..., { atomic: true })` rolls back on statement errors; a guarded `UPDATE` that matches 0 rows is not an error. `applyPaymentVerified` and `confirmReservationsForOrder` execute later statements before checking the claim/deduction results. Reproduced with SQLite-backed D1 adapters.
2. **Partial-prepay money has no complete refund path.** Staff cancel, return approval, the 24-hour sweeper, and fraud-audit cancel can strand a captured advance because refund queries look for `payments.status = 'paid'` while partial captures are `partially_paid`.
3. **The public catalog can advertise what the server cannot sell.** PDP variants are fabricated in `VariantSelector`; static product routes come from snapshots/fallback seed data; the live featured product slug returned 404 in production.
4. **CRM is a partial projection, not a system of record.** Only guest checkout calls `upsertCustomerFromOrder`, and it does so with a floating `void` promise. Buy-now, staff-created orders, and POS invoices do not feed the same CRM upsert. Marketing consent in `customers` is not kept synchronized after the one-time backfill.
5. **Recovery paths are weaker than their success messages.** Payment reconciliation's 30-minute-to-2-hour selection window is logically impossible; OTP send returns success without delivery; backup verification can return `ok: true` after a failed drill; analytics events are passed the wrong env object and silently dropped.

## 3. Architecture and trust-boundary map

### Runtime shape

- Astro SSR on Cloudflare Workers, React islands, Tailwind v4: `package.json:41-53`, `astro.config.mjs:7-23`.
- Worker entry composes Astro fetch, cron, queue routing, and DO exports: `src/entry-cloudflare.ts:35-87`.
- Bindings in `wrangler.jsonc:42-150`: D1 `DB`; KV `CACHE`/`SESSION`; five R2 buckets; Workers AI; Analytics Engine; seven DO classes; six queues with DLQs; three cron triggers.
- Prerendered storefront routes are assets. Worker-first routing is configured only for `/staff/*` and `/api/*`: `wrangler.jsonc:12-16`. This matters for security headers (RT-11).

### Trust boundaries

| Boundary | Entrants / callers | Authoritative check | Main audit result |
|---|---|---|---|
| Browser → middleware | All HTTP requests | Staff auth/RBAC/CSRF for staff mutations; selected rate limits; CSP on Worker responses (`src/middleware.ts:47-100`) | Staff shell is broadly sound statically; static assets bypass it (RT-11). |
| Browser → cart/checkout APIs | Anonymous guests with cart-session cookie | CartDO session cart; D1 variant snapshots/prices; IdempotencyDO + D1 claim (`src/pages/api/checkout.ts:83-246`) | Server pricing is strong; `in_store` parser bypass and idempotency payload/TTL gaps remain (RT-06, RT-18). |
| Browser → buy-now | Anonymous guest with session + binding cookies | DirectCheckout DO/D1 session; variant-product binding; D1 snapshots (`src/pages/api/buy-now/submit.ts:45-159`) | Variant binding exists, but persisted payment method can disagree with the resolved method (RT-21). |
| Provider → webhook/callback | UddoktaPay IPN header; browser callback query | Shared API-key header for IPN; server-to-server verify-payment; metadata payment/order binding (`src/pages/api/payments/webhook.ts:27-66`, `src/lib/payment-invoice-binding.ts:50-101`) | Body is correctly distrusted; downstream apply step is unsafe under duplicate/failed deducts (RT-01/02). |
| Worker → D1 | Checkout, staff APIs, consumers, cron | D1 is order/payment/inventory source of truth; conditional UPDATEs and atomic batches | Zero-change UPDATEs do not roll back batches; several flows check results too late (RT-01–RT-03). |
| Worker → DOs | Inventory, idempotency, cart, direct checkout, provider health, invoice counter | Per-object serialization; D1 re-sync after commits | DO/D1 split creates stranded-hold and stuck-claim windows (RT-18, RT-22). |
| Worker → Queues | Payment webhooks, order email, fraud audit, cart activity, image processing, D1 backup | Consumers re-verify/re-read D1; DLQs configured (`wrangler.jsonc:129-150`) | Fraud-audit consumer can mutate order/stock after checkout; email/backup success reporting is unreliable (RT-12, RT-26, RT-29). |
| Staff → CRM/orders | Authenticated staff roles | Middleware route RBAC + handler `requireAuth`/`requirePermission`/`can` checks | Static checks pass; authenticated runtime was not verified. Staff order creation lacks client idempotency (RT-19). |
| Worker → external services | UddoktaPay, FraudBD, Turnstile, Resend/email provider | Server-side verification; provider-health circuit breakers in clients | Turnstile fails open when its secret is absent; OTP has no delivery provider call (RT-09, RT-28). |

### Primary data flows

- **Cart checkout:** `CartDO` items → `/api/checkout` loads cookie cart, verifies Turnstile if configured, peeks/claims idempotency, prices from D1 snapshots, applies coupon atomically, calculates VAT/delivery, fraud-checks, reserves via DO+D1, inserts order/items/reservations in one D1 batch, creates a local payment row before provider charge creation, completes idempotency, then enqueues email/fraud-audit. Key lines: `src/pages/api/checkout.ts:83-246`, `248-360`, `382-487`.
- **Buy-now:** PDP link → `/buy-now/[slug]` creates/resolves a DirectCheckout session → `/api/buy-now/submit` validates session cookies, variant ownership, D1 pricing, idempotency, fraud, reservation, order insert, then provider checkout: `src/pages/api/buy-now/submit.ts:106-159`, `203-337`, `350-443`.
- **Payment:** provider callback/webhook/queue/reconciliation → `verifyPayment` → `bindProviderInvoice` → `applyPaymentVerified` → payment claim, payment status, reservation confirm/deduct, order status, DO sync: `src/lib/payments.ts:126-405`.
- **CRM:** guest checkout only → floating `upsertCustomerFromOrder` (`src/pages/api/checkout.ts:403`, `src/lib/customers.ts:8-30`). Buy-now and staff order/POS creation were not found calling it.
- **Recovery:** cron reconciliation and partial-prepay sweeper (`src/lib/cron-dispatch.ts:29-41`, `src/lib/maintenance/reconciliation.ts`, `src/lib/maintenance/partial-prepay.ts`), inventory expiry/reconcile, queue DLQs, hourly D1 backup queue.

## 4. Findings summary

Severity uses the requested scale. “Confirmed” means runtime-reproduced in an isolated harness or a complete deterministic code path with explicit preconditions. “Suspected” means the code path is plausible/complete but the decisive runtime dependency was not exercised.

| ID | Severity | Class | Finding |
|---|---:|---|---|
| RT-01 | P1 | Confirmed bug | Duplicate verified payment can deduct the same reservation twice. |
| RT-02 | P1 | Confirmed bug | Rejected inventory deduction can still confirm the reservation and mark `payment_verified`. |
| RT-03 | P1 | Confirmed bug | Failed stock deduction in staff confirm can still set `staff_confirmed` and confirm reservations. |
| RT-04 | P1 | Confirmed bug | Payment reconciliation 30m–2h window is empty; late payment after auto-cancel can become paid on a cancelled order. |
| RT-05 | P1 | Confirmed bug | Partial-prepay advances can be stranded without refund on cancel/return/sweep/fraud-cancel paths. |
| RT-06 | P1 | Confirmed bug | Public checkout parser accepts `payment_method: "in_store"` and its prepayment exemption. |
| RT-07 | P1 | Confirmed bug | PDP `VariantSelector` fabricates sizes/colors/prices/stock and IDs that checkout must reject. |
| RT-08 | P1 | Confirmed bug / config gap | Static catalog fallback/snapshot mismatch: live featured product PDP is 404 in production; seed PDPs are 200. |
| RT-09 | P1 | Confirmed capability gap | Phone OTP “send” stores a code but never calls an SMS/provider; express/data/delete are dead unless dev-code mode is on. |
| RT-10 | P1 | Confirmed bug | Reviewer name is injected with `innerHTML` on the PDP. |
| RT-11 | P1 | Confirmed bug | Prerendered production pages bypass middleware security headers/CSP. |
| RT-12 | P1 | Confirmed bug / gap | D1 backup omits newer tables, silently skips failed tables, and verification does not execute a restore. |
| RT-13 | P1 | Confirmed bug | CRM sync is partial and floating; buy-now/staff/POS orders do not call the customer upsert. |
| RT-14 | P1 | Confirmed bug | `customers.marketing_consent` is not synchronized with later consent grants/revocations. |
| RT-15 | P1 | Suspected risk | Astro/Vite critical advisories are present in the installed tree; exact production reachability is not proven. |
| RT-16 | P2 | Confirmed bug | Customer360 notes UI cannot save: literal `'{phoneJson}'` parse failure plus a quoted URL construction. |
| RT-17 | P2 | Confirmed bug | Customer deletion anonymizer leaves `customers`, consent, reviews, OTPs, and pending-deletion phone data behind. |
| RT-18 | P2 | Confirmed gap | Idempotency keys are not payload-bound; DO 24h processing can outlive D1 30m claims; D1 claim result is ignored. |
| RT-19 | P2 | Confirmed bug | Staff `/api/staff/orders/create` has no client idempotency; the sales form does not disable submit. |
| RT-20 | P2 | Confirmed design flaw | `/api/payments/create` calls the provider before persisting the local payment; concurrent calls can create orphan provider charges. |
| RT-21 | P2 | Confirmed bug | Buy-now persists the original `cod` method even when it resolves/charges `partial_prepay`. |
| RT-22 | P2 | Confirmed bug | Failure during DO sync after the D1 reservation commit can strand `reserved_quantity`. |
| RT-23 | P2 | Confirmed bug | Coupon release deletes the claim before decrementing usage; a transient failure permanently consumes the slot. |
| RT-24 | P2 | Confirmed bug | Coupon-validate rate-limit key can be rotated by changing the unsigned cart cookie. |
| RT-25 | P2 | Confirmed bug | Abandoned-cart recovery data is never populated (subtotal always 0; contact has no production caller). |
| RT-26 | P2 | Suspected risk | Fraud-audit consumer can auto-confirm/cancel and mutate stock after checkout with race-prone separate batches. |
| RT-27 | P2 | Confirmed gap | Rate-limit coverage/atomicity gaps: buy-now/cart/OTP-send lack middleware rules; KV limiter is read-modify-write. |
| RT-28 | P2 | Capability gap | Turnstile fails open when `TURNSTILE_SECRET_KEY` is absent. Production secret presence was not verified. |
| RT-29 | P2 | Confirmed bug | Transactional email templates interpolate names/addresses as raw HTML and use a truncated order ID as the order number. |
| RT-30 | P2 | Suspected risk | POS invoice creation performs DO direct sales before the invoice D1 batch; compensation/failure windows can drift stock. |
| RT-31 | P2 | Confirmed bug | Public order-tracking forms POST form-encoded data to a JSON-only API; payment callback outcome query is not consumed by the tracking page. |
| RT-32 | P2 | Confirmed gap | Migration runner always replays all migrations and has no ledger-aware skip; fresh replay passes, rerun/partial-remote safety is not proven. |
| RT-33 | P3 | Confirmed bug | Funnel/WV analytics calls pass the Astro context as env, so configured Analytics Engine bindings receive nothing. |
| RT-34 | P3 | Confirmed bug | Several visible text links/buttons are below the requested 44px target (browser-measured). |
| RT-35 | P3 | Confirmed bug | Remaining TSX islands emit React `stroke-width` DOM-property warnings. |

## 5. Detailed findings

### RT-01 — P1 · Duplicate verified payment double-deducts stock

**Evidence:** `applyPaymentVerified` builds `[claim, paymentStatus, ...deducts, ...confirms, orderStatus]` and checks the claim only after the batch (`src/lib/payments.ts:210-224`, `282-332`). The reservation-confirm statement has no `status = 'active'` guard (`src/lib/payments.ts:296-300`).

**Isolated reproduction:** Fixture had quantity 10, reserved 2, one active reservation of 1, paid amount matching. Two concurrent `applyPaymentVerified` calls both read the active reservation. Results were one `alreadyProcessed:false`, one `alreadyProcessed:true`, but final inventory was `reserved_quantity=0, sold_quantity=2` instead of `1/1`. Exactly one `payment_events` row existed.

**Root cause:** `INSERT OR IGNORE` returning 0 changes does not stop later statements in the same D1 batch. The loser still executes deduct/confirm statements; only its order-status guard happens to no-op.

**Smallest safe fix direction:** Make the claim/transition an actual gate before any stock mutation, with a recoverable claimed-but-unapplied state and a reconciliation path. Do not merely move the existing check after the batch. Add `status='active'` to reservation confirms as defense in depth.

**Regression test:** `TEST-PAY-001` — concurrent duplicate callback/webhook/reconciliation delivery; assert sold/reserved move once and exactly one order transition occurs.

### RT-02 — P1 · Rejected deduction still yields `payment_verified`

**Evidence:** In the full-payment path, deduct statements are guarded by `reserved_quantity >= qty`, but confirm statements are unconditional by ID and the order update is in the same batch (`src/lib/payments.ts:282-313`). The code checks `eventResult` after the batch and then treats `orderAfter.status === 'payment_verified'` as success (`src/lib/payments.ts:319-364`).

**Isolated reproduction:** Active reservation quantity 1, but `reserved_quantity=0`. Result: `ok:true, status:'paid'`, order `payment_verified`, reservation `confirmed`, inventory unchanged. The expected over-allocated/manual-review path was bypassed.

**Fix direction:** Verify every deduct and reservation-confirm `meta.changes` before advancing the order; on any zero-change, transition to an explicit exception state and release/alert without confirming reservations. This needs a state design that survives a crash between sub-steps.

**Regression test:** `TEST-PAY-002` — paid verification with reserved drift; assert no normal `payment_verified`, no confirmed reservation unless stock actually moved.

### RT-03 — P1 · Failed staff confirmation can advance the order

**Evidence:** `confirmReservationsForOrder` appends caller statements (the staff-confirm route's order update + history) into the same batch, then checks only inventory statement indices after commit (`src/lib/inventory.ts:381-391`; route statements at `src/pages/api/staff/orders/[id]/confirm.ts:104-118`).

**Isolated reproduction:** Reservation quantity 1, `reserved_quantity=0`, extra order update to `staff_confirmed`. Result was `ok:false` from the helper, but final state was order `staff_confirmed` and reservation `confirmed`.

**Fix direction:** Do not embed unguarded caller side effects in the deduct batch. Use a claim/transition-first design or verify-and-compensate with explicit recovery; the route must not report success when the helper reports failure.

**Regression test:** `TEST-INV-001` — forced deduct failure during staff confirm; assert order/history/reservation remain unchanged or enter a named exception state.

### RT-04 — P1 · Reconciliation recovery window can never select a payment

**Evidence:** `staleCutoff = now - 30m`, `abandonedCutoff = now - 2h`, then the query requires `created_at >= staleCutoff AND created_at < abandonedCutoff` (`src/lib/maintenance/reconciliation.ts:49-50`, `119-132`). That interval is empty for every `now`.

**Isolated reproduction:** Order created one hour before `now` with pending payment. `reconcilePendingPayments` returned `{checked:0,fixed:0,abandoned:0,errors:0}`.

**Related late-payment path:** The first pass can auto-cancel after 2h and release reservations (`src/lib/maintenance/reconciliation.ts:55-97`). A later verified payment can still mark the payment paid; because no reservations remain active and the order-status update only matches pending states, the order can remain cancelled while payment state says paid (`src/lib/payments.ts:275-313`, `337-344`). The callback then redirects as paid (`src/pages/api/payments/callback.ts:56-67`).

**Fix direction:** Correct the window to `>= abandonedCutoff AND < staleCutoff`; add a cancelled-after-payment exception/refund-required state; never let apply-verified return a customer-facing paid success for a cancelled order without staff-visible exception handling.

**Regression tests:** `TEST-REC-001` (30m–2h selection), `TEST-REC-002` (payment lands after auto-cancel).

### RT-05 — P1 · Partial-prepay captured advances are missed by refund paths

**Evidence:**

- Staff cancel only enters refund logic for a payment row with `status = 'paid'`, even when the order is `partially_paid`: `src/pages/api/staff/orders/[id]/cancel.ts:98-110`.
- Partial captures are written as payments `partially_paid`: `src/lib/payments.ts:231-242`.
- Return approval refunds only when `payment.status === "paid"`: `src/pages/api/staff/returns/[id]/approve.ts:169-179`.
- The 24h partial-prepay sweeper cancels stock/orders but performs no provider refund and leaves `payment_status='partially_paid'`: `src/lib/maintenance/partial-prepay.ts:41-96`.
- Fraud-audit blocked-cancel likewise releases stock/cancels without a refund branch: `src/queues/consumers.ts:395-406`.

`claimRefundAmount` itself correctly allows `paid`, `partially_paid`, and `partially_refunded` (`src/lib/payment-refunds.ts:26-36`); callers fail to select those rows.

**Fix direction:** Centralize refund eligibility by captured amount/status, include `partially_paid`, add durable refund-pending states, and make sweeper/fraud/cancel paths either refund or create a tracked staff exception.

**Regression tests:** `TEST-REF-001` staff cancel of partial-prepay; `TEST-REF-002` return approval; `TEST-REF-003` sweeper/fraud cancel. Assert provider refund called once with advance amount and `refunded_amount_paisa` capped.

### RT-06 — P1 · Public parser accepts staff-only `in_store`

**Evidence:** `parseCheckoutCart` accepts `in_store` as a payment method (`src/lib/checkout-pricing.ts:55-59`). `calculatePrepayment` exempts `in_store` (`src/lib/prepayment.ts:41-43`). Guest checkout only skips COD limits when the method is not `cod` (`src/pages/api/checkout.ts:294-314`) and then persists the method (`src/pages/api/checkout.ts:396`).

**Isolated reproduction:** `parseCheckoutCart({payment_method:'in_store', cart:[qty 3]})` returned `paymentMethod:'in_store'`; `calculatePrepayment(3,100000,'in_store')` returned `{required:false, advancePaisa:0, balancePaisa:0}`.

**Impact:** An anonymous caller who passes Turnstile (when configured) can bypass quantity/value COD safeguards and create a pending-review “in-store” order with stock reserved. It is not auto-confirmed, which is why this is P1 rather than P0.

**Fix direction:** Public cart parser allowlist must be `cod | uddoktapay | partial_prepay` only. Keep `in_store` exclusive to authenticated staff order creation, which already branches on channel (`src/pages/api/staff/orders/create.ts:66`, `143`).

**Regression test:** `TEST-CHK-001` — public payload with `in_store` returns 400 before pricing/reservation side effects.

### RT-07 — P1 · PDP fabricates orderable variants

**Evidence:** `VariantSelector` invents S/M/L/XL sizes, an alternate color, stock counts, and a +20000 paisa price; IDs are synthetically suffixed (`src/islands/VariantSelector.tsx:45-69`). PDP scripts pass the active synthetic ID to add-to-cart/buy-now (`src/pages/products/[slug].astro:289-316`, `324-329`). Checkout loads only real published D1 variants (`src/lib/checkout-pricing.ts:104-148`), and buy-now validates variant ownership (`src/pages/api/buy-now/submit.ts:152-159`).

**Runtime evidence:** The built PDP server-renders “Emerald” and synthetic size buttons for a product whose snapshot variant is `M / Maroon`. A production read-only GET for the seed PDP also contained `Emerald`.

**Fix direction:** Remove mock generation. Snapshot/API must carry all real variants with price/availability or the PDP must query a real variants endpoint. Until then, do not render selectable options that did not come from D1/catalog data.

**Regression test:** `TEST-PDP-001` — for a multi-variant fixture, every rendered variant ID exists in D1 and add-to-cart/buy-now preserves that exact ID.

### RT-08 — P1 · Static catalog can 404 the real featured product

**Evidence:**

- Snapshot generation exits 0 without required env vars despite the header saying build must fail: `scripts/build-static-snapshots.ts:8-20`.
- Snapshot availability is `quantity - reserved_quantity` and ignores `sold_quantity`: `scripts/build-static-snapshots.ts:54-56`.
- Catalog falls back to seed/demo products whenever a snapshot is absent/invalid, with no production-environment guard: `src/data/catalog.ts:71-77`.
- Homepage featured hydration replaces the static grid with `/api/public/featured` results (`src/pages/index.astro:153-173`), relying on static PDP routes from the snapshot/fallback set.

**Production read-only checks:** `GET /api/public/featured` returned a real product slug `bin-sayed-three-piece`; `GET /products/bin-sayed-three-piece` returned **404**. Seed PDPs such as `bin-sayed-embroidered-three-piece` returned 200, while its reviews API returned 404. This proves the deployed static route set and live D1 catalog are divergent. It does not by itself prove which exact build-time env state produced the deployment.

**Fix direction:** Fail production builds without a valid snapshot (or render PDPs from SSR/D1), exclude demo/seed fallback in production, include `sold_quantity` in availability, and add a post-deploy link check from featured API slugs to PDP status.

**Regression test:** `TEST-CAT-001` — build with missing snapshot env fails in production mode; `TEST-CAT-002` — every featured API slug resolves to a PDP.

### RT-09 — P1 · OTP delivery does not exist in the send path

**Evidence:** `sendPhoneOtp` generates and hashes a code, inserts it, and returns `{ok:true}`; the only delivery mechanism is an optional `dev_code` returned to the caller (`src/lib/phone-verification.ts:78-115`, `src/pages/api/me/verify-phone/send.ts:24-35`). No SMS/email/provider call exists in that flow. The checkout UI auto-fills `dev_code` when present (`src/islands/GuestCheckout.tsx:59-67`).

**Impact:** In production without `ALLOW_DEV_PHONE_OTP=1`, express autofill, data export, and deletion requests cannot be completed because the user never receives the code. If that flag were enabled in production, anyone could request a code for any phone and receive it in the API response, then mint a verification token for that phone — a conditional P0. Production flag state was **not verified**.

**Fix direction:** Integrate a real SMS provider behind a fail-closed config check; never return `dev_code` outside local dev; add a startup/deploy assertion that the dev-code flag is unset in production.

**Regression test:** `TEST-OTP-001` — with a fake provider, send calls provider once and response contains no code; `TEST-OTP-002` — production mode rejects dev-code responses/config.

### RT-10 — P1 · Reviewer name HTML injection

**Evidence:** Review submission stores a trimmed caller-supplied name up to 80 chars (`src/pages/api/products/[slug]/reviews.ts:52-56`). Public GET returns it raw (`src/pages/api/products/[slug]/reviews.ts:24-32`). PDP rendering inserts `r.name` directly into `innerHTML`; only the body is stripped of `<>&` (`src/pages/products/[slug].astro:185-191`).

**Impact:** A delivered-order reviewer can store HTML in the display name. Staff moderation approves by status only (`src/pages/api/staff/reviews/[id]/[action].ts:21-27`) and does not encode. Execution/impact is amplified by RT-11 because production PDPs have no CSP.

**Fix direction:** Build review DOM with `textContent`, or escape every interpolated field. Treat moderation as approval of content, not sanitization.

**Regression test:** `TEST-REV-001` — canary name such as `<img src=x onerror=...>` renders as text and creates no element/handler.

### RT-11 — P1 · Static production pages have no CSP/security headers

**Evidence:** Middleware sets CSP and related headers on Worker responses (`src/middleware.ts:163-187`), but assets are worker-first only for `/staff/*` and `/api/*` (`wrangler.jsonc:12-16`), and generated `dist/client/_headers` contains only an immutable cache rule for `/_astro/*`.

**Production read-only checks:** Homepage and PDP responses had no `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, or HSTS. SSR/API checks (`/checkout`, `/api/public/featured`) did have CSP/`nosniff`.

**Impact:** Clickjacking and injection protections assumed from middleware do not apply to prerendered storefront pages. This directly worsens RT-10.

**Fix direction:** Serve static HTML worker-first with middleware headers, or emit a correct `_headers` policy for assets. Because nonces are dynamic, static inline scripts need hashes/external files rather than per-request nonces.

**Regression test:** `TEST-SEC-001` — deployed homepage/PDP/category responses assert CSP, XCTO, frame policy, and HSTS presence.

### RT-12 — P1 · Backup is incomplete and verification is not a restore

**Evidence:**

- Hardcoded `TABLES` list (`src/lib/maintenance/backup.ts:29-75`) omits newer tables including `tax_rates`, `roles`, `role_permissions`, `guest_carts`, `checkout_sessions`, `provider_health`, `pending_deletions`, `csrf_signing_keys`, `direct_checkout_activity`, `suppliers`, `purchase_orders`, `goods_receipts`, `pos_cash_drawer_sessions`, courier remittance tables, `ai_generation_trials`, `customer_marketing_consent`, `product_reviews`, and `customers`.
- Per-table failures are caught and written as comments, then the dump is still encrypted/signed as a backup (`src/lib/maintenance/backup.ts:118-142`, `152-177`).
- Verification downloads/decrypts and counts `-- Table:` comments; it does not execute the dump into a scratch database. After a drill exception it still writes a summary and returns `ok:true` when the latest object is fresh (`src/lib/maintenance/backup.ts:298-373`).
- The queue consumer ignores the returned `written` count; if `BACKUPS` is absent, `backupD1ToR2` returns `{written:0}` and the consumer still audits “completed” and acks (`src/lib/maintenance/backup.ts:104-109`, `src/queues/consumers.ts:431-448`).

**Fix direction:** Derive the table manifest from `sqlite_master` with an explicit exclusion list for secrets/ephemeral tables; fail the backup if any included table is skipped; make the consumer fail when `written !== 1`; execute a real restore into scratch D1/SQLite and reconcile row counts/checksums. Keep DO parity as a separate drill.

**Regression test:** `TEST-DR-001` — corrupt/newest-table fixture proves verification fails; `TEST-DR-002` — restore drill executes SQL and verifies critical tables.

### RT-13 — P1 · CRM synchronization is partial

**Evidence:** The only production call site for `upsertCustomerFromOrder` found was guest checkout, invoked as a floating promise: `src/pages/api/checkout.ts:403`. The helper's own header claims guest, buy-now, and POS all feed `customers` (`src/lib/customers.ts:1-5`), but buy-now submit and staff order creation/POS invoices do not call it. The upsert swallows all errors (`src/lib/customers.ts:15-29`).

**Impact:** Customer360 undercounts/misses buy-now, phone/staff, in-store, and POS customers. Guest-checkout CRM writes can be lost if the isolate ends before the floating promise completes; there is no `waitUntil`/outbox/retry evidence in that call.

**Fix direction:** Put customer projection in the same durable order-commit/outbox path for every order channel, await or `waitUntil` with failure logging plus a reconciliation job over `orders`.

**Regression test:** `TEST-CRM-001` — create one order through each channel with a failing first CRM write; assert eventual exactly-one aggregate update.

### RT-14 — P1 · Marketing consent projection can be stale in both directions

**Evidence:** Consent writes only `customer_marketing_consent` (`src/pages/api/me/consent.ts:36-40`). No later code updates `customers.marketing_consent`; the only writer found is migration `0074`, which seeds it from an unordered `LIMIT 1` consent row (`db/migrations/0074_customers_backfill_seed.sql:10-11`). Customer list displays `customers.marketing_consent` directly (`src/pages/staff/customers.astro:49`), and Customer360 checks the stale customer column before the latest consent row (`src/pages/staff/customers/[phone].astro:49-50`).

**Impact:** A grant after backfill can remain invisible in the list. A revocation after a seeded grant can remain “opted-in” in both list and detail. The second direction is a consent-compliance risk.

**Fix direction:** Make `customer_marketing_consent` the single source and project it transactionally to `customers`, or stop storing the duplicated flag and derive list/detail from the latest consent row.

**Regression test:** `TEST-CRM-002` — grant then revoke; list and detail reflect revocation immediately.

### RT-15 — P1 · Critical dependency advisories require a patched release decision

**Evidence:** `npm audit` exited 1 with 36 vulnerabilities: 2 critical, 21 high, 13 moderate. Critical packages were `astro` (<=7.4.6) and `vite` (8.2.0–8.2.4 in the transitive tree). The repo declares Astro `^7.2.0` (`package.json:45`). High findings include `@cloudflare/vite-plugin`, `wrangler`, `miniflare`, `sharp`, `undici`, `happy-dom`, and others, many likely build/test-only.

**Limits:** Exact exploitability in the deployed Worker was not proven. Astro config uses image service `build:"compile", runtime:"passthrough"` (`astro.config.mjs:12-15`), and no MDX surface was established in this pass. Treat this as a release-blocking suspected risk, not a confirmed exploit.

**Fix direction:** Patch Astro/Vite/Wrangler through the normal lockfile upgrade path, rerun the full suite/build/browser smoke, and record reachability for remaining highs. Do not use forced audit remediation blindly.

### RT-16 — P2 · Customer360 notes cannot save

**Evidence:** The page computes `phoneJson` but the inline script does `JSON.parse('{phoneJson}')` literally (`src/pages/staff/customers/[phone].astro:37`, `97-107`). The fetch URL is also built as `'/api/staff/customers/\'' + phoneJs + '\'/notes'`, yielding quoted path segments. The API expects an unquoted phone matching `^[0-9+\-]{8,15}$` (`src/pages/api/staff/customers/[phone]/notes.ts:15-18`).

**Impact:** The script throws before binding the handler; the form falls back to a same-page GET and notes are not saved. Viewers also see a Save button even though persistence requires `orders.update`; the API correctly rejects them server-side.

**Fix direction:** Embed JSON with Astro serialization/`set:html` carefully or use a data attribute + `textContent`; construct the URL with `encodeURIComponent(phone)`; hide/disable the action when `canManage` is false.

### RT-17 — P2 · Deletion anonymizer leaves duplicate PII stores

**Evidence:** `anonymizeCustomer` updates only `orders` and `cart_activity`, then redacts audit rows for those orders (`src/lib/customer-deletion.ts:91-112`). It does not touch `customers` (phone PK, name, email, notes), `customer_marketing_consent`, `product_reviews.phone/name`, OTP rows, checkout sessions, or the `pending_deletions` row's phone fields.

**Impact:** Staff Customer360 and related stores can still expose the deleted phone/name/email after the workflow reports completion.

**Fix direction:** Build a per-phone data inventory and anonymize/delete every store, including backups' retention limits and pending-deletion row minimization. Verify with a post-deletion search by phone/email/name fragments in fixtures.

### RT-18 — P2 · Idempotency is not payload-bound and TTLs diverge

**Evidence:** Idempotency records store key/status/order/response but no request hash (`src/lib/idempotency.ts:16-56`; `db/migrations/0001_initial_v6_8a_schema.sql:280-287`). `IdempotencyDO` processing/completion TTL is 24h (`src/do/idempotency-do.ts:75-129`), while D1 claims expire in 30m (`src/lib/idempotency.ts:37`). Checkout/buy-now ignore the boolean result of `claimIdempotency` after a successful DO claim (`src/pages/api/checkout.ts:236-246`; `src/pages/api/buy-now/submit.ts:257-268`). If `IDEMPOTENCY_DO` is absent, `doClaim` returns claimed without a D1 atomic gate (`src/lib/do-client.ts:260-269`).

**Impact:** Same key + changed payload can replay the first response instead of being rejected. A crashed in-flight request can leave the DO processing for 24h while D1 recovery expires after 30m. A D1 claim failure after DO claim success is silently ignored.

**Fix direction:** Store a canonical request hash with the claim; return 409 on key reuse with a different hash; align recovery TTLs; fail closed if the D1 claim cannot be inserted; add a stuck-processing sweeper tied to order lookup.

### RT-19 — P2 · Staff order creation can duplicate on retry/double-submit

**Evidence:** `/api/staff/orders/create` mints a fresh internal key per request for coupon release only; it does not accept or enforce a client idempotency key (`src/pages/api/staff/orders/create.ts:29-36`, `162-236`). The phone-order form handler does not disable the submit button while fetching (`src/pages/staff/sales/new.astro:70-102`). The in-store form does disable, but the endpoint still lacks a durable request key.

**Fix direction:** Require `Idempotency-Key` (or body key) scoped to staff user + payload hash; disable submit in all staff sales forms.

### RT-20 — P2 · Payment creation calls provider before local persistence

**Evidence:** `/api/payments/create` calls `createPaymentCheckout` before inserting the local payment row (`src/pages/api/payments/create.ts:84-112`). Checkout/buy-now correctly insert the local row first. The partial unique active-payment index prevents duplicate local rows, but concurrent calls can both reach the provider; the loser suppresses its provider URL and returns the winner's row, leaving an orphan provider invoice whose `metadata.payment_id` has no local payment to bind.

**Fix direction:** Insert a `created` local payment with the local invoice ID first, call the provider, then update to pending; on insert conflict, return/reuse the existing row without a second provider call.

### RT-21 — P2 · Buy-now persists the wrong payment method

**Evidence:** Buy-now resolves a COD request to `partial_prepay` when required (`src/pages/api/buy-now/submit.ts:226-255`), calculates advance/balance from the resolved method, and charges with `type:'partial_prepay'`, but inserts `payment_method: paymentMethod` — the original value — into the order (`src/pages/api/buy-now/submit.ts:316-332`, `362-371`, response at `426-443`).

**Impact:** D1/staff reporting can show COD for an order with a 50% advance and pending online payment. Downstream logic keyed by `payment_method` is unreliable for these rows.

**Fix direction:** Persist `resolvedPaymentMethod`; add a backfill/report to find rows where advance/balance imply partial-prepay but method is `cod`.

### RT-22 — P2 · DO sync failure can strand D1 reserved stock

**Evidence:** `reserveVariants` commits D1 reservations, then calls `syncVariantsFromD1` before returning success (`src/lib/inventory.ts:102-110`). Checkout sets `stockReserved=true` only after `reserveVariants` returns ok (`src/pages/api/checkout.ts:343-360`), so a throw during sync bypasses the catch-block release keyed on that flag.

**Isolated reproduction:** With a stub DO whose `/sync` throws after a successful reserve, the call rejected and D1 `reserved_quantity` remained 1 with no order/reservation row.

**Fix direction:** Treat post-commit sync as a compensatable step inside `reserveVariants` itself (release D1 + DO on sync failure), or return a partial-success state the caller must compensate. Add a sweeper for reserved stock with no active reservation rows.

### RT-23 — P2 · Coupon release can permanently consume a usage slot

**Evidence:** `releaseCouponUsageAtomic` deletes the claim row first, then decrements `coupons.used_count` in a separate statement (`src/lib/money.ts:109-127`).

**Isolated reproduction:** Claim recorded; injected failure on the coupon UPDATE. First release threw after deleting the claim. Retry returned `false`; `used_count` remained 1.

**Fix direction:** Decrement and delete claim in one atomic batch, checking both changes; or decrement first with a claim state machine that can safely retry.

### RT-24 — P2 · Coupon brute-force limiter key is client-forgeable

**Evidence:** `/api/checkout/validate-coupon` keys rate limiting by the raw `zb_cart_sid` cookie when present, otherwise IP (`src/pages/api/checkout/validate-coupon.ts:25-29`). Cart session cookies are unsigned UUIDs accepted from the request header (`src/pages/api/cart/index.ts:9-13`).

**Impact:** Rotating a fake `zb_cart_sid` cookie creates a fresh limiter bucket, defeating the per-session defense. The endpoint remains an oracle for coupon validity/expiry/minimum.

**Fix direction:** Key by IP plus a server-signed session identifier; never trust an unsigned cookie as a rate-limit identity. Consider removing the preview oracle or returning a uniform invalid response.

### RT-25 — P2 · Abandoned-cart recovery projection is empty by construction

**Evidence:** `CartDO.publishActivity` always sends `subtotalPaisa: 0` and no customer contact (`src/do/cart-do.ts:344-352`). The cart API surface does not expose the DO `contact` action (`src/pages/api/cart/index.ts:105-171`), and no production caller of `doUpdateCustomerContact` was found. The queue consumer only writes `customer_phone` when a message happens to include `customerContact` (`src/queues/consumers.ts:500-505`). Abandoned scan requires non-null email and allowed consent (`src/queues/consumers.ts:107-121`).

**Impact:** The recovery email path has no eligible rows from the normal cart flow. This is a capability gap, not a pricing-integrity issue, because checkout reprices from D1.

**Fix direction:** Either wire contact capture explicitly at checkout start with consent, or remove/disable the dead recovery job until its data contract is implemented.

### RT-26 — P2 · Fraud-audit consumer is a second, racy order actor

**Evidence:** After checkout, the consumer rechecks FraudBD and unconditionally updates `orders.fraud_decision` (`src/queues/consumers.ts:360-379`). If approved and still `pending_review`, it calls the older `confirmReservedVariants` helper and then separately flips the order (`src/queues/consumers.ts:381-392`). If blocked, it releases reservations and cancels in separate steps (`src/queues/consumers.ts:395-406`). The stock-confirm helper decrements `quantity` and `reserved_quantity` rather than shifting reserved→sold (`src/lib/inventory.ts:270-316`), unlike `confirmReservationsForOrder`.

**Risk:** A staff cancel/confirm racing the consumer can leave stock moved without the intended order state, or an order auto-confirmed without the staff review that `pending_review` implies. Blocked-partial-prepay cancellation also intersects RT-05.

**Fix direction:** Make fraud-audit advisory-only or route its transitions through the same guarded state-machine helpers as staff confirm/cancel, with version/status guards and refund handling.

### RT-27 — P2 · Rate-limit gaps and non-atomic counters

**Evidence:** Middleware rules cover `/api/checkout`, payments/create, staff login, tracking, consent, checkout-profile, analytics vitals, fraud override, API keys, and reviews, but not `/api/buy-now/submit`, `/api/cart`, or `/api/me/verify-phone/send` (`src/middleware.ts:28-45`). OTP send has a per-phone D1 count (max 3/10m) but no per-IP limit. The KV limiter does get-then-put without atomic increment (`src/middleware.ts:136-144`), so concurrent bursts can exceed nominal limits.

**Fix direction:** Add endpoint rules for buy-now/cart OTP surfaces; use a D1/DO-backed atomic counter for critical limits; keep fail-closed behavior for critical routes when the store errors.

### RT-28 — P2 · Turnstile fails open when secret is missing

**Evidence:** Guest checkout verifies Turnstile only if `TURNSTILE_SECRET_KEY` exists (`src/pages/api/checkout.ts:109-118`); buy-now has the same shape (`src/pages/api/buy-now/submit.ts:173-183`). Staff login logs loudly but still proceeds when unconfigured (`src/pages/api/staff/login.ts:121-128`).

**Limit:** Production secret presence was not verified. This is a configuration/capability gap, not a confirmed production bypass.

**Fix direction:** In production, fail closed at startup/deploy checks if the secret is absent for login/checkout surfaces; keep local-dev behavior explicit.

### RT-29 — P2 · Email output encoding and wrong order number

**Evidence:** Transactional templates interpolate `order.name`, `order.address`, and payment method directly into HTML (`src/lib/email.ts:37-73`). The queue consumer builds `order_number` as `orderId.slice(0,8).toUpperCase()` instead of selecting `orders.order_number` (`src/queues/consumers.ts:186-226`). `sendTransactionalEmail` also inserts a second `email_log` row under a random ID after the consumer's deterministic claim row (`src/lib/email.ts:95-101`).

**Impact:** Customer mail can contain attacker-controlled markup (mail clients vary in sanitization) and a non-order reference that support cannot match to the ZB order number. Log reconciliation is split across two row conventions.

**Fix direction:** Escape all template fields; select and use the real `order_number`; make the consumer claim row the single log row updated by the send result.

### RT-30 — P2 · POS invoice stock movement is split across DO/D1 compensations

**Evidence:** `createInvoice` optionally performs DO `directSale` for every line before the invoice D1 batch (`src/lib/invoices.ts:358-381`), then compensates with reverse sales if the batch fails or loses the idempotency race (`src/lib/invoices.ts:409-472`, `500-543`). The DO direct-sale itself writes D1 sold/stock-adjustment rows before the invoice exists (`src/do/variant-inventory-do.ts:204-240`). When the DO is absent, deduct statements are included in the batch but their per-line `meta.changes` are not verified before returning success (`src/lib/invoices.ts:371-381`, `439-497`).

**Limit:** This lane was code-traced only; no POS runtime reproduction was run. Production binds the DO, which mitigates the no-DO branch.

**Fix direction:** Move POS stock+sold+invoice creation behind one recoverable state machine with idempotent line-level mutations keyed by invoice attempt, and verify every deduct result.

### RT-31 — P2 · Public tracking forms cannot reach the JSON API

**Evidence:** `/orders` and `/order-track` use native `<form method="post" action="/api/orders/track">` submissions (`src/pages/orders.astro:16`, `src/pages/order-track.astro:17`). The route only calls `request.json()` and returns 400 on form-encoded bodies (`src/pages/api/orders/track.ts:14-19`). The payment callback redirects to `/order-track?payment=...&order_number=...` (`src/pages/api/payments/callback.ts:22-27`), but the tracking page has no script consuming those params.

**Isolated reproduction:** A synthetic form-encoded POST with the same field names returned `400 {error:'Invalid JSON body'}` instead of reaching lookup (404 for an unknown synthetic order).

**Fix direction:** Accept both JSON and form-encoded bodies server-side, or submit via fetch in the page. Consume callback outcome params and prefill order number; keep phone entry explicit.

### RT-32 — P2 · Migration runner is not rerun-safe by design

**Evidence:** `scripts/apply-migrations.ts` sorts and executes every `db/migrations/*.sql` file with no `schema_migrations` skip check (`scripts/apply-migrations.ts:13-52`). Several migrations rebuild tables with `INSERT ... SELECT *` column-order assumptions (for example `0013`, `0017`, `0018`). Remote mode strips top-level transaction wrappers (`scripts/apply-migrations.ts:21-31`), so remote replay semantics differ from local file replay.

**Positive evidence:** A fresh in-memory SQLite replay of all 74 migrations passed. That proves clean-slate SQL compatibility only; it does not prove rerun safety, remote partial-failure behavior, or that production schema equals the migration set.

**Fix direction:** Make the runner ledger-aware and resumable; test fresh, rerun, and injected mid-migration failure paths against disposable D1/SQLite.

### RT-33 — P3 · Analytics binding is unreachable from the vitals endpoint

**Evidence:** The endpoint passes the whole Astro context as the env argument to `trackMetric` (`src/pages/api/analytics/vitals.ts:21-26`, `36-41`), while `trackMetric` expects an env object with `ANALYTICS` (`src/lib/analytics.ts:28-30`).

**Isolated reproduction:** With a fake Analytics Engine binding placed on the stubbed Cloudflare env, a valid funnel event returned 204 but `writeDataPoint` was never called.

**Impact:** Funnel/CWV observability decisions based on this endpoint are unreliable. This does not affect order correctness.

### RT-34 — P3 · Sub-44px visible targets remain

**Browser evidence:** At every tested width/theme, homepage text links measured 16–20px high; category breadcrumb/select measured 15px/36px; checkout “My orders” measured 27px; PDP breadcrumb links measured 15px and detail tabs 42px.

**Assessment:** Several are below even WCAG 2.2's 24px minimum target size; all are below this engagement's 44px app-feel requirement. No horizontal overflow or header overlap was found.

### RT-35 — P3 · React DOM property warnings in remaining TSX islands

**Evidence:** Browser console reported `Invalid DOM property 'stroke-width'. Did you mean 'strokeWidth'?` The Search island occurrence was fixed in the audited branch, but grep still finds `stroke-width` in `MobileMenu.tsx`, `CartDrawer.tsx`, and `ProductGallery.tsx`.

**Impact:** Console noise and possible rendering inconsistency; not a commerce-integrity defect.

## 6. Business-invariant matrix

| Invariant | Verdict | Evidence |
|---|---|---|
| Server prices/totals are authoritative | **Mostly pass** | Checkout ignores client money and prices from D1 snapshots (`src/lib/checkout-pricing.ts:104-168`, `src/pages/api/checkout.ts:214-269`). Display/catalog paths can still mislead (RT-07/08). |
| Integer paisa arithmetic | **Pass in core paths** | `assertPaisa`/integer helpers (`src/lib/money.ts:3-17`); display floors taka in places. |
| One logical checkout = one order | **Fail risk** | Payload-unbound idempotency (RT-18), staff-create lacks client key (RT-19), payment replay stock effect (RT-01). |
| Stock cannot go negative / oversell | **Fail risk** | Guarded updates prevent negative quantities, but reserved/sold/quantity can drift and available can become inconsistent (RT-01–03, RT-22). |
| Reservation release/restore exactly once | **Fail risk** | Claim/release helpers exist, but sync failure and fraud-consumer races bypass exactly-once handling (RT-22, RT-26). |
| Invalid/stale transitions rejected | **Fail** | Zero-change batch statements still allow later side effects (RT-02/03); late payment after cancel (RT-04). |
| Cancel/refund exactly once | **Partial** | Full-payment refund cap is atomic (`src/lib/payment-refunds.ts:26-36`); partial-prepay selection is missed by callers (RT-05). |
| CRM aggregates reconcile | **Fail** | Only guest checkout upserts, floating and swallow-error (RT-13); consent projection stale (RT-14). |
| Role + object authorization | **Static pass; runtime not verified** | Middleware maps staff API permissions and handlers re-check (`src/middleware.ts:72-90`; handlers sampled). No safe staff session was available for runtime role probes. |
| Demo isolation | **Pass by construction** | Demo PDP hides order controls (`src/pages/products/[slug].astro:85-122`); checkout snapshots require published D1 variants (`src/lib/checkout-pricing.ts:115-128`). |
| Success only after durable effect | **Fail in several paths** | Payment/staff false-success (RT-02/03), OTP ok without delivery (RT-09), backup completed with `written:0` possible (RT-12), analytics 204 without a binding write (RT-33). |

## 7. Adversarial scenario matrix

Evidence levels: **Runtime** = isolated Vitest/SQLite or browser; **Code** = complete deterministic trace; **Partial** = relevant functions exercised but not the full endpoint/Cloudflare runtime; **Not verified** = prerequisite absent.

| # | Scenario | Result | Evidence level |
|---:|---|---|---|
| 1 | Two buyers race for last unit | **Control pass (partial)** | Isolated `reserveVariants` concurrent calls on SQLite adapter: exactly one winner, reserved=1. Not a Cloudflare D1/DO run. |
| 2 | Same checkout submitted twice concurrently | **Fail risk** | Full endpoint not run (needs CartDO/Turnstile/env). Duplicate verified-payment application double-deducted in RT-01; idempotency design gaps in RT-18. |
| 3 | Lost success response, client retries | **Partial** | D1 `recordOrderInProgress` recovery exists (`src/pages/api/checkout.ts:141-164`, `405`), but DO/D1 TTL divergence can strand processing (RT-18). No full endpoint run. |
| 4 | Idempotency key reused with changed payload | **Confirmed gap** | No payload hash in DO/D1 records (RT-18). |
| 5 | Price/stock changes while cart open | **Partial pass** | Server reprices from D1 at submit and rejects missing variants; PDP can show fabricated/stale variants before submit (RT-07/08). |
| 6 | Coupon final redemption race | **Control pass** | Isolated concurrent `applyCouponAtomic`: one winner, `used_count=1`. Release-failure defect is RT-23. |
| 7 | Payment succeeds, finalization fails | **Fail** | RT-02/03 reproduced false confirmed/verified states. |
| 8 | Webhook delivered twice / out of order | **Fail / partial** | Duplicate apply double-deducts (RT-01). Out-of-order/late-after-cancel path traced in RT-04; provider-before-persist race in RT-20. |
| 9 | Reservation expiry races payment | **Partial** | D1 sweep excludes pending_review/pending_payment (`src/lib/inventory.ts:219-227`); DO alarm only clears DO memory (`src/do/variant-inventory-do.ts:74-106`). Late payment after release/cancel remains unsafe (RT-04). |
| 10 | Cancellation/refund repeated | **Partial fail** | Full refund cap is atomic; partial-prepay refunds are missed by cancel/return/sweeper selection (RT-05). |
| 11 | CRM sync fails after order | **Fail** | Floating guest upsert + missing buy-now/staff/POS call sites (RT-13). |
| 12 | Low-privilege staff accesses another role's resource | **Not verified at runtime** | Static middleware/handler checks inspected; no safe authenticated staff session was used. |
| 13 | XSS canary in name/note/review | **Confirmed code path** | Review name → `innerHTML` (RT-10); email templates interpolate raw fields (RT-29). No live canary was inserted. |
| 14 | Demo item submitted to checkout | **Pass by construction** | Demo variants are absent from D1; snapshot loader requires published products/non-deleted variants. |
| 15 | D1/DO/Queue failure at critical boundary | **Fail** | DO sync failure strands reservation (RT-22); coupon release failure leaks slot (RT-23); backup/queue false success (RT-12). |

## 8. D1 schema, consistency, and migration findings

### Positive controls

- Fresh SQLite replay of migrations `0001`–`0074` passed.
- Core money/order tables have non-negative CHECKs in the initial/rebuilt schemas (for example `db/migrations/0001_initial_v6_8a_schema.sql:175-247`, `0013_order_state_machine_constraints.sql:39-65`).
- Active-reservation uniqueness exists per `(order_id, variant_id)` (`db/migrations/0027_stock_reservations_status_rebuild.sql:28-30`).
- One-active-payment partial unique index exists (`db/migrations/0032_payments_order_unique_active.sql:9-11`).
- Provider-invoice uniqueness exists (`db/migrations/0066_payments_provider_invoice_unique.sql:1-6`).
- Payment-event dedup was moved to provider event identity (`db/migrations/0050_payment_events_provider_event_id.sql:33-35`), but refund claims in cancel/return flows still insert random IDs with `INSERT OR IGNORE`, so that index does not dedupe them when provider fields are null. The atomic refund-amount cap is the real guard for full payments.

### Gaps

- `available` is generated as `quantity - reserved_quantity - sold_quantity` with no CHECK that reserved+sold ≤ quantity (`db/migrations/0017_variants_stock_generated.sql:19-29`). Individual counters cannot go below zero, but available can drift negative if higher-level flows misapply transitions — exactly what RT-01–RT-03 demonstrate.
- No DB invariant enforces `orders.total_paisa = subtotal + delivery + vat - discount` or `advance + balance = total`. Application code normally maintains these; staff-create patches extra columns in a separate UPDATE after insert (`src/pages/api/staff/orders/create.ts:209-212`), so crash windows can leave defaults inconsistent.
- `payment_events` has no singleton constraint for order-cancel refunds; safety depends on `claimRefundAmount`, which is why the partial-status selection bug in RT-05 matters.
- The migration runner is not ledger-aware or rerun-proven (RT-32). Production schema equality with the repo was **not verified**; no remote D1 queries were run.
- Backup manifest drift is a schema-governance failure: new tables were added without updating `TABLES` (RT-12).

## 9. Missing safeguards vs optional enhancements

### Required safeguards (not optional polish)

- Payment/stock transition atomicity and recovery states (RT-01–05).
- Public payment-method allowlist excluding `in_store` (RT-06).
- Real variant data on PDP; no fabricated selectable options (RT-07).
- Production catalog build fail-closed + featured→PDP link verification (RT-08).
- Real OTP delivery or feature-disable; production guard on dev-code mode (RT-09).
- Output encoding for reviews/email; CSP/security headers on static HTML (RT-10/11/29).
- Backup manifest completeness, fail-on-skip, and executed restore drill (RT-12).
- Durable CRM/consent projection for every order channel (RT-13/14).
- Idempotency payload binding, aligned TTLs, claimed-result handling, and staff-create client keys (RT-18/19).
- Partial-prepay refund states across cancel/return/sweeper/fraud paths (RT-05/26).
- Atomic rate limiting and endpoint coverage for buy-now/cart/OTP (RT-27).

### Optional enhancements

- 44px targets for secondary text links/tabs/selects (RT-34).
- React DOM property cleanup (RT-35).
- Funnel analytics repair (RT-33) — operationally useful, not commerce-blocking.
- Price display precision (several surfaces floor paisa to whole taka) and search variant-label fallback polish.
- Lighthouse mobile budgets for homepage/PDP — **not measured** in this audit; do not claim the earlier ≥85/≥95 targets.

## 10. Verification evidence and limitations

### Baseline commands

| Check | Result |
|---|---|
| `npx vitest run` (actual repo) | **Pass:** 151 files, 1,037 tests. Output included a localhost:3000 connection-refused log from a test double; not treated as warning-free. |
| `npm run typecheck` | **Pass** (`tsc --noEmit`). |
| `npm run build:skip-snapshots` in isolated snapshot | **Pass.** This intentionally skips D1 snapshot generation and therefore cannot prove production catalog correctness. |
| Fresh migration replay | **Pass:** all 74 migrations in order on in-memory SQLite 3.49.1. Not a remote D1 or rerun test. |
| `npm audit --json` | **Fail (expected):** exit 1; 2 critical, 21 high, 13 moderate. Reachability triage still required. |
| `npm run audit:drift` | **Invalid evidence:** local ripgrep rejected a look-around pattern and `.tsx` file type; the command exited 1 after generating an untracked report. That generated artifact was removed and its counts were not relied upon. |

### Isolated adversarial harness

- Location (outside repo): `C:/Users/star/AppData/Local/Temp/opencode/redteam-2026-12-28/snapshot/tests/audit-redteam.test.ts`
- Adapter: real SQLite SQL behind a small D1-shaped facade. This exercises application SQL/logic and batch statement execution, but it is **not** Cloudflare D1, Durable Objects, Queues, or Miniflare.
- Result: **11 tests: 2 controls passed, 9 invariant checks failed** (RT-01–RT-09 plus the coupon-release check). Failure summaries were used as evidence; passing controls were last-unit reservation and final coupon redemption.

### Browser checks (local)

- 80 route/viewport checks: `/`, category, representative PDP, `/cart`, `/checkout`, `/orders`, `/order-track`, `/demo` at 320/375/390/768/1440, light/dark.
- All documents returned 200; no horizontal overflow, missing navigation, or header overlap was detected.
- Small targets were measured and are reported in RT-34.
- Console/network issues: local featured-image 404s, PDP reviews 404 then 429 under repeated QA load, analytics vitals 429 under repeated QA load, and React `stroke-width` warnings. The 429s are partly QA-traffic artifacts; the endpoint/rate-limit design issue is RT-27.
- No checkout/payment/OTP submissions were made. Authenticated staff screens were **not** visually verified.

### Production read-only checks

Performed only unauthenticated GET/header checks; no orders, payments, messages, or data writes.

- Static homepage/PDP: 200 but no CSP/XCTO/XFO/HSTS (RT-11).
- SSR/API `/checkout` and `/api/public/featured`: CSP present.
- Featured API real slug `bin-sayed-three-piece`: PDP 404 (RT-08).
- Seed PDP `bin-sayed-embroidered-three-piece`: 200; reviews API 404; HTML contained fabricated “Emerald” variant content (RT-07).

### Explicitly not verified

- Authenticated staff role/object authorization at runtime.
- Real UddoktaPay charge/refund/webhook delivery and SSLCommerz fallback behavior.
- FraudBD, Turnstile, Resend, and SMS provider behavior with live credentials.
- Production D1 schema/data equality, DO storage state, queue DLQ contents, or backup objects in R2.
- Miniflare/Cloudflare-local D1/DO/Queue integration for the isolated reproductions.
- Lighthouse Performance/Accessibility scores.
- Restore execution from a real R2 backup.
- Load/concurrency behavior beyond bounded local concurrent calls.

## 11. Prioritized remediation plan

### Phase 0 — Stop the bleeding (decision + containment)

1. Treat prepaid payment verification and staff confirmation as unsafe until RT-01–RT-03 are fixed; add manual reconciliation for orders whose payment is paid but reservations are not confirmed.
2. Fix the reconciliation window (RT-04) and add a cancelled-but-paid exception queue.
3. Remove `in_store` from the public parser immediately (RT-06) — smallest change, highest certainty.
4. Verify production `ALLOW_DEV_PHONE_OTP` is unset; if set anywhere, rotate/treat exposed verification tokens as compromised and disable express/data/delete until a provider exists (RT-09).
5. Patch Astro/Vite advisories in a dedicated dependency PR with full regression (RT-15).

### Phase 1 — Money and stock correctness

1. Redesign payment/stock transitions around explicit claim states that survive crashes; verify every deduct/confirm change count before side effects.
2. Unify staff confirm, fraud-audit confirm, payment confirm, and POS direct sale behind one tested transition library.
3. Implement partial-prepay refund selection/state across cancel, return, sweeper, and fraud-cancel (RT-05).
4. Persist buy-now local payment before provider call everywhere; persist resolved payment method (RT-20/21).
5. Add Miniflare/D1 integration tests for concurrent duplicate payment, failed deduct, late payment after cancel, and partial refund.

### Phase 2 — Catalog and public journey

1. Remove fabricated variants; ship all real variants/prices/availability to PDP or query them live.
2. Make production builds fail without a valid snapshot; remove production demo fallback; fix availability to include sold quantity.
3. Accept form-encoded tracking submissions and render payment-callback outcomes.
4. Add featured→PDP and sitemap→PDP production smoke checks.

### Phase 3 — CRM, privacy, and recovery

1. Add a durable order→customer projection/outbox for guest, buy-now, staff, and POS channels; backfill reconciliation from `orders`.
2. Single-source marketing consent and sync the customer projection transactionally.
3. Complete deletion anonymization inventory across all PII stores.
4. Fix Customer360 notes save path and permission-aware UI.
5. Rebuild backup manifest/restore drill; fail closed on skipped tables or missing bucket.

### Phase 4 — Platform hardening

1. Payload-bound idempotency with aligned TTL/recovery; staff-create client keys.
2. Static-asset CSP/security headers; review/email output encoding.
3. Atomic rate limiting and coverage for buy-now/cart/OTP; fail-closed Turnstile config in production.
4. Queue producer fail-closed observability where silent no-op would lose work; cron job isolation so one failure does not skip unrelated jobs.
5. Browser accessibility pass for sub-44px targets and React DOM warnings; measure Lighthouse separately rather than inferring it.

## 12. Conclusion

**Confirmed broken:** payment/stock atomicity under duplicate or failed deductions; reconciliation selection; partial-prepay refunds; public `in_store` acceptance; fabricated PDP variants; static catalog routing for the live featured product; OTP delivery; review HTML injection; static-page security headers; backup completeness/verification; CRM/consent projection; Customer360 notes; tracking form contract; analytics binding; coupon release/rate-limit edges.

**Still suspected:** fraud-audit consumer races, POS compensation drift, production reachability of specific Astro advisories, Turnstile secret absence, and any authenticated-staff authorization bypass. These need safe runtime fixtures or credentials to promote/dismiss.

**Not verified:** live payment/refund/webhook behavior, live OTP/email/FraudBD/Turnstile providers, production D1/DO/Queue state, authenticated staff runtime authorization, Lighthouse scores, and actual R2 backup restore.

**Three highest-priority next actions**

1. Fix and integration-test RT-01–RT-05 as one money/stock transition program before enabling or scaling prepaid orders.
2. Fix RT-06–RT-08 together: public payment-method allowlist, real PDP variants, and fail-closed production catalog generation.
3. Confirm `ALLOW_DEV_PHONE_OTP` is unset everywhere, then either integrate real OTP delivery or disable OTP-dependent features (RT-09).

**Approval/access needed before fixes:** approval to modify payment/inventory state machines and run Miniflare integration tests; production config confirmation for Turnstile/OTP flags (no secrets in the report); provider sandbox or fake-provider fixtures for UddoktaPay/FraudBD/SMS; a safe staff test account for runtime RBAC checks; and explicit approval before any production data repair/backfill.

## 13. Remediation status (phasewise fixes, branch `fix/redteam-phasewise`)

| Phase | Commits | RT items addressed | State |
|---|---|---|---|
| 0 Containment | `6105c5a` | RT-06 (public `in_store` rejected), RT-04 window bind order, RT-09 fail-closed OTP (503 in prod; dev code localhost-only) | Fixed + tests |
| 1 Money/stock | `4d69a06` | RT-01 claim-first verified payment, RT-02 deduct-failure exception, RT-03 verified staff confirm, RT-05 partial-prepay refund selection (cancel + returns) | Fixed + tests |
| 2 Catalog | `ac666c8` | RT-07 real variants API (mock generator deleted), RT-08 snapshot fail-closed + sold-inclusive availability + prod-no-fallback | Fixed + tests |
| 3 CRM/security | `d1b2bb6` | RT-13 all-channel CRM upsert, RT-14 consent projection (+migration 0075), RT-16 notes URL, RT-17 deletion coverage, RT-10 reviews textContent, RT-29 email escape/order number, RT-31 tracking form + callback banner, RT-33 analytics env, RT-12 backup manifest/fail-on-skip/honest verify, RT-11 static CSP `_headers`, RT-27 rate-limit coverage, RT-28 Turnstile fail-closed, RT-34/35 tap targets + strokeWidth | Fixed + tests |
| 4 Platform | `e7ae4d5` | RT-18 payload-bound idempotency + TTL alignment (+migration 0076), RT-19 staff-create idempotency, RT-20 payments/create persist-first + metadata binding, RT-21 buy-now resolved method, RT-22 DO sync swallow, RT-23 coupon release compensation, RT-24 coupon IP key, RT-25 cart contact wiring, RT-26 fraud consumer verified helper, RT-30 POS aggregate precheck, RT-32 ledger-aware migration runner | Fixed + tests |
| 5 Close-out | `fc831e2`, `a5b50f6` | RT-05 already-cancelled partially_paid refund path via staff cancel; failed-claim resubmission (402→partial_prepay retry unblocked); static `_headers` CSP verified against served bytes (self-review found the post-build helper was base64-encoding content instead of hashing — fixed and empirically verified `missing: []` for all inline scripts) | Fixed + tests |
| 6 Residuals | `59f6fed` | RT-30 no-DO POS deduct verification + replay-deduct compensation; RT-27 atomic D1 counters for critical rate-limit routes (+migration 0077, fail-closed when neither D1 nor KV available, stale-window cleanup in daily cron) | Fixed + tests |
| 7 Astro 7 migration | `8c3db3d` | RT-15 Astro 7.5.3 + @astrojs/cloudflare 15.0.0 + @cloudflare/vite-plugin 2.x; wrangler.jsonc → cloudflare.config.ts (staging/dev/production); deploy via `cf deploy` from `.cloudflare/output/v1/`; worker-served CSP (runWorkerFirst + hash-only `generateStaticPageCSP` + served-byte hash module with two-pass build) | Fixed + tests + production verified |
| 8 Restore drill | `a28e3ad` | RT-12 `scripts/restore-drill.mjs`: R2 download → AES-256-GCM decrypt → full migration replay + dump execution in scratch node:sqlite → executed-vs-manifest row-count comparison + `foreign_key_check` (+`--live` D1 comparison). Backup manifest covered `rate_limit_counters` (was silently missing — every prior backup was an incomplete restore point); manifest-coverage test replays the schema. `BACKUP_ENCRYPTION_KEY` set on production (the code's own "production MUST set" invariant) so artifacts are decryptable for drills | Fixed + tests + production artifact downloaded |
| 9 SMS + Lighthouse | `7e6b376` | RT-09 env-driven SMS gateway (`SMS_API_URL` `{phone}`/`{code}` + `SMS_API_KEY` secret + optional auth header/scheme/message template; 10s abort; fails closed on non-2xx/network/unconfigured); verify-phone/send wires it (delivery real, code never in response; unconfigured stays 503). Production Lighthouse recorded (see below) | Fixed + tests + production scores recorded |

**Deferred / residual (explicit):**

- **RT-15 dependencies:** FIXED in phase 7 (`8c3db3d`) — Astro 7.5.3 + @astrojs/cloudflare 15.0.0 (+ @cloudflare/vite-plugin 2.x) shipped. `cf migrate` generated `cloudflare.config.ts` (staging/dev/production modes); wrangler.jsonc retained for d1/kv CLI workflows. Offline builds run with `remoteBindings:false` + `CLOUDFLARE_VITE_FORCE_LOCAL=true` (no CF API token needed at build time); deploys use `npx cf deploy` against `.cloudflare/output/v1/`. Workers assets do not support `_headers`, so security headers now come from the worker: `runWorkerFirst:true` + entry wrapper attaching hash-only `generateStaticPageCSP` + XFO/nosniff/referrer to prerendered pages, middleware unchanged for SSR/staff. `src/generated/csp-served-hashes.ts` carries the served-byte hash union; `astro-build.mjs` builds twice so the bundle never lags page edits. Production verified: CSP+XFO on `/`, `/index.html`, PDP, category, checkout, order-track, staff/login; islands hydrate; cart drawer opens; zero `/_astro` CSP violations.
- **RT-09 provider:** OTP now fails closed (503) in production instead of pretending delivery. Phase 9 adds the delivery half: a generic env-driven HTTP gateway (`src/lib/sms-provider.ts`). Activation is owner-side: set `SMS_API_URL` (supports `{phone}`/`{code}` placeholders) in production config and `npx wrangler secret put SMS_API_KEY`; optional `SMS_API_AUTH_HEADER`/`SMS_API_AUTH_SCHEME`/`SMS_API_MESSAGE_TEMPLATE` adapt to any Bangladeshi gateway. Until activated the endpoint keeps failing closed with 503.
- **RT-12 restore execution:** the weekly Worker check downloads and authenticates the backup, then reads its manifest. The local drill (`node scripts/restore-drill.mjs`) executes the dump in scratch SQLite and checks row counts and foreign keys. Use the key material that encrypted the selected artifact. The 05:00 UTC artifact downloaded successfully, but its original key was unavailable locally. A SQLite round-trip also caught a generated inventory column in the dump; new backups omit it so SQLite can recompute it. A successful restore of a fresh scheduled production backup is still pending.
- **Backup + search incident (2026-12-28):** the last successful backup observed was at 05:00 UTC. Production D1 lacked `ai_generation_trials`; migrations 0067 and 0068 restored the table and index. The 09:00 UTC cron and backup consumer ran, but the consumer refused to produce a partial dump because reading `products_fts` failed with `no such column: T.category`. Its FTS5 declaration referenced `category` and `tags`, which do not exist on `products`. Migration 0078 rebuilt the index against the actual product columns and restored search (`/api/search?q=bin` returned 200 with results). The reason earlier backups succeeded was not established. Reconcile the incomplete production migration ledger against the live schema before using it to decide which migrations to replay.
- **RT-30 no-DO fallback:** FIXED in phase 6 — deduct results verified, losing-replay deducts compensated, failed invoice removed atomically. DO-bound production path unchanged.
- **RT-27 atomicity:** FIXED for critical routes in phase 6 (atomic D1 upsert counters + fail-closed when no backing store). Non-critical routes still use the KV read-modify-write limiter (bounded impact).
- **RT-10/RT-11 production hardening (post-approval deploy round):** merge to `main` at `4fdef13`; production migrations 0075/0076/0077 applied remotely (payload_hash column + rate_limit_counters verified); production deploys `bbd59471` → `03003946` → `322ef06c`. Static per-path CSP shipped (root policy on `/*` — bare `/` does not match; per-page detach+set for the rest, verified live: CSP+XFO present on `/`, PDP, categories, checkout, staff login). Header menu/cart + ProductCard quick-add + categories sort converted from inline handlers to `src/scripts/storefront-events.ts` (inline handlers were CSP-blocked live); Cloudflare insights beacon domain added to script-src/connect-src; snapshot query fixed (`COALESCE(parent.slug, c.slug)`) so top-level categories no longer invalidate the catalog — real featured product PDPs now prerender and return 200 (were 404 live). Browser-verified: homepage menu/cart handlers fire, PDP add-to-cart badge 0→1, zero CSP violations on home, no overflow.
- **Production data/infra findings surfaced by deploy (NOT code, pre-existing):** product_images rows point at placeholder R2 keys (`products/b2000000-…/main.jpg`) missing from R2 → 404 images on home/PDP; `cdn.zabirboutiques.com` fails DNS (ERR_NAME_NOT_RESOLVED) for image subresources. Owner action: fix image rows/R2 objects and add the cdn DNS record.
- **RT-12 restore execution:** backup now fails on skipped tables and verification honestly reports failure; the weekly drill still counts dump comments (in-worker), but the local drill executes the restore for real — see phase 8 row above.
- **Production Lighthouse (2026-12-28, headless Chrome CLI):** home: performance 0.77, accessibility 1.0, best-practices 0.96, SEO 1.0. PDP (`/products/bin-sayed-three-piece`): performance 0.99, accessibility 0.97, best-practices 0.96, SEO 1.0. Known console errors on both = the pre-existing 404 product image (placeholder R2 key) and `cdn.zabirboutiques.com` DNS failure (owner action below). PDP accessibility residual: three color-contrast findings (success-green `#16a34a` on white 3.29:1, muted `#737373` on `#f4f4f5` 4.31:1, nav press-link 10px 3.89:1) — token-level design decisions for the owner, not remediation-scope fixes.
- **RT-08 operations:** production deploys must set `CF_ACCOUNT_ID`/`CF_D1_DATABASE_ID`/`CF_D1_READ_TOKEN` (or the build now fails by design). Migrations 0075/0076/0077 applied 2026-12-28 (done). The runner now skips ledger-recorded versions automatically.

**Verification:** Vitest, TypeScript, the production snapshot build, local migration replay, and storefront browser smoke were run during remediation. The production Astro migration, CSP, catalog routes, and search were checked live. End-to-end SMS delivery still requires a configured gateway and a test recipient. Production backup restoration remains open until the local drill passes on a scheduled artifact.
