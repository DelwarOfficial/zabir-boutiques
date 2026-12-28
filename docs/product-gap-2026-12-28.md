# Product Gap Report — Zabir Boutiques as CRM + E-commerce Landing

Date: 2026-12-28 · Method: product-lens (Mode 3 User Journey Audit + Mode 2 Founder Review), evidence-based (code + DB schema verified, file paths cited)

## What the product is today

A COD-first boutique storefront (Astro/Cloudflare) with a strong operations core:
orders + fraud + inventory + POS + returns + invoices + RBAC staff app, guest
checkout with server-authoritative pricing, abandoned-cart email cron, PWA,
policies, order tracking by phone+order number. Missing: almost everything that
makes a store *grow* — customer memory, social proof, funnel measurement, and
Bangla-native conversion paths.

## Critical gaps (block the "CRM" and "landing" promises)

### C1 — There is no CRM: no customers table, no customer 360
- Evidence: `src/db/schema/` has no customers table; orders denormalize
  name/phone (`src/db/schema/orders.ts:6-7`); staff "Support" only searches the
  orders table (`src/pages/staff/support/search.astro` — `FROM orders o`).
- Consequence: staff cannot answer "who is this customer, what have they bought,
  what did they return, are they flagged?" without manual phone-by-phone
  grepping. Repeat buyers are invisible. The `customer_consent` table
  (`db/migrations/0011`) has no UI writing to it.
- Next step: `customers` table (phone unique) + Customer 360 page in staff
  (history, returns, consent, notes, tags) + backfill from orders.

### C2 — Zero social proof on the landing page and PDP
- Evidence: no reviews/testimonial table in any migration (0001-0068); no
  rating/review UI component; the WooCommerce reference (`the-clarify`) the
  operator pointed at has a reviews carousel and star ratings as a core pattern.
- Consequence: BD COD buyers convert on trust; the landing currently asks them
  to trust a static page. The page's Facebook has 695K followers — unshown.
- Next step: reviews (order-verified) + testimonials section on homepage + star
  rating on product cards; even a static "as seen on Facebook — 695K followers"
  strip ships this week.

### C3 — Returning customers get no express checkout (CRM value unrealized)
- Evidence: phone OTP identity exists (`src/pages/api/me/verify-phone/*`),
  yet every checkout re-types name/phone/address; nothing stores a reusable
  delivery profile.
- Consequence: the highest-value behavior (repeat purchase) has maximum
  friction. This is the single biggest revenue lever a CRM unlocks.
- Next step: "save my address for next time" consent checkbox at checkout +
  phone-OTP express checkout prefill.

### C4 — The funnel is unmeasurable
- Evidence: analytics is Core-Web-Vitals only (`src/lib/analytics.ts` trackMetric;
  `/api/analytics/vitals`). No add_to_cart / begin_checkout / purchase events.
- Consequence: nobody can say whether the landing converts, where drop-off
  happens, or whether the new demo catalog works. The staff dashboard reports
  orders but not funnel.
- Next step: 4 funnel events into the existing Analytics Engine dataset + a
  conversion tile on the staff dashboard.

## Logical gaps (flows that don't connect)

### L1 — WhatsApp cart hand-off is missing (the BD-native conversion path)
- Evidence: `wa.me` links are bare (no prefilled message with cart contents);
  `order_channel` enum already includes `'whatsapp'` (`src/db/schema/orders.ts:21`)
  but no UI path produces it.
- Next step: "Order via WhatsApp" on cart/checkout that deep-links with the
  formatted item list + address; staff marks the order channel.

### L2 — Abandoned-cart recovery emails, but the mandatory field is phone
- Evidence: recovery requires `customerEmail` (`src/queues/consumers.ts:104`);
  guests mostly skip email at cart stage → recovery misses the majority; no
  WhatsApp/SMS recovery.
- Next step: extend the abandoned scan to WhatsApp/SMS via the same consent gate.

### L3 — No lead capture or offer surface on the landing
- Evidence: no newsletter UI, no subscriber storage, no announcement bar; the
  order-success screen (highest-intent moment) captures no consent.
- Next step: announcement bar (site_settings-driven), order-success opt-in
  writing to `customer_consent`.

### L4 — Landing goes stale between builds
- Evidence: homepage is `prerender = true`; featured/collections read the
  build-time snapshot. Staff publishing a product doesn't surface it until the
  next deploy.
- Next step: on-demand revalidation from the staff product-publish path, or
  server-render the featured strip.

### L5 — The cart page promises free delivery the server never honors
- Evidence: hardcoded ৳5000 threshold + progress bar in `src/islands/CartContent.tsx:6`
  (previously flagged in review); no server-side setting implements it.
- Next step: either implement the threshold in checkout pricing or remove the bar.

### L6 — English-only storefront for a Bangla-first audience
- Evidence: FB page copy is Bangla; site strings are English; no i18n wiring.
- Next step: Bangla for the money-path strings (hero, cart, checkout, order
  success) first — not full Polylang.

## ICE ranking (impact × confidence ÷ effort, 1-5 each)

| # | Gap | I | C | E | ICE |
|---|-----|---|---|---|-----|
| C2 | Reviews + social proof | 5 | 5 | 3 | **8.3** |
| L1 | WhatsApp cart hand-off | 5 | 5 | 2 | **12.5** |
| C4 | Funnel events | 4 | 5 | 2 | 10 |
| C1 | Customers + Customer 360 | 5 | 4 | 3 | 6.7 |
| C3 | Express checkout for repeat buyers | 5 | 3 | 4 | 3.8 |
| L2 | WhatsApp abandoned-cart recovery | 4 | 3 | 3 | 4 |
| L3 | Announcement bar + consent capture | 3 | 5 | 2 | 7.5 |
| L5 | Honor or remove the ৳5000 promise | 3 | 5 | 1 | 15 |
| L4 | Landing freshness | 3 | 4 | 3 | 4 |
| L6 | Bangla money-path strings | 4 | 4 | 4 | 4 |

(ICE > 10 are quick wins: WhatsApp hand-off, the ৳5000 fix, funnel events.)

## Recommended order

1. **This week:** L5 (one-line honesty fix) → L1 (WhatsApp hand-off — the enum
   already exists) → C4 (4 events) → L3 announcement bar.
2. **Next sprint:** C2 reviews (order-verified) + homepage testimonials.
3. **Then:** C1 customers/Customer 360 (the real CRM) → C3 express checkout on
   top of it → L2 recovery over the consented channels.
