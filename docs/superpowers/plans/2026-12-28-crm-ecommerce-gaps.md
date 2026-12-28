# CRM + E-commerce Gaps — Master Implementation Plan

> Executed inline (executing-plans, this session). One commit per task, TDD where behavior is testable, file-content tests for static markup per repo precedent.

**Goal:** Close all 10 gaps from docs/product-gap-2026-12-28.md in the recommended order.

**Spec:** docs/product-gap-2026-12-28.md (evidence + rationale live there)

## Phase 1 — Quick wins

### Task 1 (L5): Free-delivery threshold becomes real, settings-driven
- New site_settings key `commerce.free_delivery_threshold_paisa` (default `0` = disabled, seed migration 0070).
- `/api/checkout` + `checkout-pricing.calculateDeliveryPaisa`: when threshold > 0 and subtotal ≥ threshold → delivery 0 (server-authoritative).
- `/cart`: CartContent threshold prop from settings; bar hidden when 0, shows real progress when set. No more fake ৳5000.
- Tests: unit test on the delivery calc (threshold boundary: below/at/above), file-content for the cart bar prop.

### Task 2 (L1): WhatsApp cart hand-off
- `src/lib/whatsapp-order.ts` (pure): `buildWhatsAppOrderUrl(phone: string, items, customer?)` → `https://wa.me/<number>?text=<encoded list>` (URL-encoded item lines + total; number from `store.social_whatsapp`).
- Buttons: `/cart` page ("Order via WhatsApp") + checkout page trust strip link; `order_channel` marking stays staff-side.
- Tests: unit tests for URL shape/encoding (phone digits only, multiline encode, empty-cart guard).

### Task 3 (C4): Funnel events
- `trackMetric` gains event names: `add_to_cart`, `begin_checkout`, `purchase` (MetricEvent type extension).
- Fire: RootLayout quick-add script (inline, fetch to vitals endpoint), AddToCartButton island, `/checkout` mount (begin_checkout), GuestCheckout + BuyNowLandingForm success (purchase with order_number hash? — no PII: send order_number only).
- `/api/analytics/vitals` accepts these metric names (validate allowlist).
- Tests: file-content for each fire point + vitals allowlist test.

### Task 4 (L3): Announcement bar + order-success consent
- site_settings `announcement_message` (+ optional `announcement_url`) in PUBLIC_KEYS/DEFAULTS + SettingsTabs Store group field.
- Header renders announcement bar when message non-empty (both RootLayout storefronts).
- Order success (GuestCheckout): optional consent checkbox "Save my number for offers (WhatsApp/SMS)" → POST `/api/me/consent` (new: upsert customer_consent phone+marketing, rate-limited, no auth needed beyond the just-placed order's phone in body? — require order_number+phone match to prevent consent spam).
- Tests: file-content + consent endpoint unit test with D1 mock pattern used elsewhere.

## Phase 2 — Social proof (C2)

### Task 5: Reviews foundation
- Migration 0071: `product_reviews` (id, product_id, order_id, phone, name, rating 1-5 CHECK, body, status pending|approved|hidden, created_at) + indexes; rollback deletes.
- POST `/api/products/[slug]/reviews`: order-verified (phone+order_number must match a delivered/completed order containing that product), rate-limited, 1 review per order-product; status pending.
- GET `/api/products/[slug]/reviews`: approved only, newest 20.
- PDP reviews section (list + "write a review" form when signed order context — always show form, server verifies).
- Tests: endpoint unit tests with D1 mock (repo pattern), file-content for PDP section.

### Task 6: Staff moderation + homepage proof
- `/staff/reviews` (products.manage RBAC): pending list, approve/hide buttons (POST endpoints, CSRF).
- Homepage: Facebook proof strip (followers count + link) — static copy verified from page; testimonials section reads approved reviews of featured products (server-side in index SSR task 9).
- Tests: file-content + RBAC test for the staff page.

## Phase 3 — CRM core (C1) + express checkout (C3)

### Task 7: Customers table + backfill
- Migration 0072: `customers` (phone PK, name, email, marketing_consent, notes, first_order_at, last_order_at, orders_count, total_spent_paisa, created_at, updated_at).
- Backfill in same migration (INSERT ... SELECT GROUP BY phone FROM orders) — data migration, single rebuild-style statement discipline not required for seed-style? Follow repo migration test rules (0040+ single structural statement; backfill = INSERT..SELECT counts as one statement).
- Upsert on order creation: `/api/checkout`, `/api/buy-now/submit`, POS create (one shared `upsertCustomerFromOrder` in lib).
- Tests: migration fixture test + upsert unit test.

### Task 8: Staff Customer 360
- `/staff/customers` (search + list, orders.view RBAC) + `/staff/customers/[phone]` (profile: aggregates, order history, consent, notes edit POST).
- Nav entry in staff-menu (support group).
- Tests: file-content + RBAC (staff-menu test extension).

### Task 9 (C3): Express checkout
- POST `/api/checkout-profile` {phone, otp_verified_token?}: reuse `me/verify-phone` send/confirm to bind a short-lived cookie; profile endpoint returns last order's name/address + saved consent (phone-verified only, rate-limited).
- Checkout page: "Returning customer? Verify phone to autofill" flow above Contact.
- Tests: endpoint tests + file-content.

## Phase 4 — Freshness + language + recovery

### Task 10 (L4): Landing freshness
- Ruling: keep static-first PWA; homepage featured section switches to client-side hydration from `/api/public/featured` (new: top 8 published products w/ image, cache 300s) with SSR fallback content — landing updates within minutes without a rebuild.
- Tests: endpoint test + file-content.

### Task 11 (L6): Bangla money-path strings
- Hero, cart, checkout, order-success, track — Bangla primary copy (keep policy/legal pages EN).
- Tests: file-content spot checks.

### Task 12 (L2): Abandoned-cart recovery upgrade
- Email recovery gains cart contents + reorder deep-link; WhatsApp **send** requires Business API credentials — implement message builder + config guard, deferred sending (needs operator's WA Business API). Honest note in final report.
- Tests: unit test on builder.

## Global Constraints
- No PII in analytics events (order_number only for purchase).
- Every new endpoint: rate limits via existing middleware patterns, RBAC on staff routes, CSRF for staff mutations.
- Migrations: follow `migration-single-statement` rules (0040+ discipline), rollback file required.
- Bangla copy reviewed against the operator's Facebook tone.
