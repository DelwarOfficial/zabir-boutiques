# Graphs: /astro, /ECC, UI pro max, and the storefront they act on

Produced with the `graphify` workflow on 2026-12-29. Scope: the three layers named in the
command (`/astro`, `/ECC`, `UI pro max`) and the Astro storefront they review.

Names in the graphs are taken from the code. Routes, islands, API methods, schema tables,
bindings and import counts were extracted by script from `src/`, `wrangler.jsonc` and
`package.json`; the checkout and cart lifecycles were read line by line. Assumptions and
omissions are listed at the end.

## 1. What the three scopes are

| Scope | Where it lives | What it is |
| --- | --- | --- |
| `/astro` | `.opencode/command/astro.md`, `.opencode/skills/astro/SKILL.md`, `opencode.json` (`mcp.Astro docs`) | The project command and skill bound to the Astro 7 app, plus the Astro docs MCP it consults |
| `/ECC` | `~/.claude/skills` (445 skill folders), routed by `~/.claude/CLAUDE.md` → `skill-router`; in the repo: `skills/` and `skills-lock.json` | The working discipline: test first, verify, patch narrowly, audit |
| UI pro max | `~/.agents/skills/ui-ux-pro-max` (also `~/.claude/skills/ui-ux-pro-max`) | Design intelligence: `search.py` over `data/*.csv` and `data/stacks/*.csv` |

## 2. Capability map: how work reaches a skill

```mermaid
flowchart TD
  U["Prompt or slash command"] --> OC["OpenCode session"]

  OC --> CMD[".opencode/command"]
  CMD --> C1["astro.md"]
  CMD --> C2["graphify.md"]
  CMD --> C3["skills.md"]
  CMD --> C4["caveman.md"]

  OC --> PS["Project skills · .opencode/skills (14 SKILL.md)"]
  PS --> PS1["astro"]
  PS --> PS2["graphify"]
  PS --> PS3["platform/: cloudflare, durable-objects, workers-best-practices, wrangler"]
  PS --> PS4["security/: cloudflare-one, cloudflare-one-migrations, turnstile-spin"]
  PS --> PS5["ai/: agents-sdk, sandbox-sdk"]
  PS --> PS6["email/cloudflare-email-service"]
  PS --> PS7["performance/web-perf"]
  PS --> PS8["caveman"]
  C1 -.-> PS1
  C2 -.-> PS2

  OC --> RB["Repo bundle · opencode.json: skills.paths = [skills]"]
  RB --> RB1["skills/cloudflare-zabir"]
  RB --> RB2["skills/caveman"]
  SL["skills-lock.json: 7 skills from JuliusBrussee/caveman"] -.-> RB

  OC --> ECC["/ECC · ~/.claude/skills (445 folders)"]
  CL["~/.claude/CLAUDE.md: skill routing"] --> SR["skill-router"]
  SR --> ECC
  ECC --> E1["test-driven-development · verification-before-completion · surgical-patch"]
  ECC --> E2["ponytail-audit · production-audit · browser-qa"]
  ECC --> E3["design-taste-frontend: lint.mjs, inspect.mjs"]

  OC --> UP["UI pro max · ~/.agents/skills/ui-ux-pro-max"]
  UP --> UPM["scripts/search.py over data/*.csv and data/stacks/*.csv"]

  OC --> MCP["MCP: Astro docs (remote) · opencode.json"]
  PS1 -. "answers Astro API questions from" .-> MCP
```

## 3. The review path: where the three scopes meet the storefront

```mermaid
flowchart LR
  UPM["UI pro max<br/>search.py: ux-guidelines.csv, stacks/astro.csv"] -->|"High-severity rules"| AUD["Measured audit<br/>contrast, names, labels, focus, targets<br/>light and dark · 390 / 768 / 1440"]
  DT["design-taste-frontend<br/>inspect.mjs, lint.mjs"] -->|"overflow, type scale, chrome"| AUD
  ASTRO["/astro<br/>.opencode/skills/astro + Astro docs MCP"] -->|"framework facts"| AUD
  AUD --> RANK["Ranked gaps"]
  RANK --> FIX["Fix at the narrowest layer<br/>test first (ECC: tdd, surgical-patch)"]
  FIX --> GATES["vitest · tsc --noEmit · astro build · inspect 0 FAIL<br/>(ECC: verification-before-completion)"]
  GATES --> LOOK["Open the screenshots and critique"]
  LOOK --> FIX
  GATES --> COMMIT["Local commit"]
```

## 4. UI pro max: internal dependency map

```mermaid
graph LR
  SK["SKILL.md"] --> S["scripts/search.py"]
  S --> CORE["scripts/core.py"]
  S --> DS["scripts/design_system.py"]
  DS --> CORE
  DS --> RC["scripts/reasoning_contract.py"]
  DS --> PV["scripts/preview.py"]
  V["scripts/validate_data.py"] --> CORE
  V --> RC
  CORE --> D1["data/ux-guidelines.csv"]
  CORE --> D2["data/styles.csv, products.csv, colors.csv,<br/>typography.csv, landing.csv, icons.csv,<br/>charts.csv, motion.csv, google-fonts.csv"]
  CORE --> D3["data/stacks/astro.csv<br/>(22 stack files)"]
  DS --> D4["data/ui-reasoning.csv"]
  RC --> D4
  SK --> REF["references/quick-reference.md<br/>references/pro-rules.md"]
```

## 5. Storefront routes and where islands hydrate

```mermaid
flowchart TD
  subgraph PRE["Prerendered at build time"]
    HOME["/ · pages/index.astro"]
    CAT["/categories/[slug]"]
    COL["/collections/[slug]"]
    PDP["/products/[slug]"]
    BLOG["/blog · /blog/[slug]"]
    SG["/size-guide"]
    ROB["/robots.txt"]
  end

  subgraph SSR["Rendered on request (Cloudflare Worker)"]
    ABOUT["/about"]
    CARTP["/cart"]
    CHECKOUT["/checkout"]
    BUY["/buy-now/[slug]"]
    TRACK["/orders · /order-track"]
    LEGAL["/terms · /privacy · /return-policy"]
    DEMO["/demo · /demo/[slug]"]
    ERR["/404 · /500"]
    SM["/sitemap.xml"]
  end

  RL["layouts/RootLayout.astro"]
  HOME & CAT & COL & PDP & BLOG & SG & ABOUT & CARTP & CHECKOUT & BUY & TRACK & LEGAL & DEMO & ERR --> RL

  subgraph ISL["React islands, all client:idle"]
    SE["islands/Search.tsx"]
    CD["islands/CartDrawer.tsx"]
    MM["islands/MobileMenu.tsx"]
    AB["islands/AddToCartButton.tsx"]
    PG["islands/ProductGallery.tsx"]
    VS["islands/VariantSelector.tsx"]
    CC["islands/CartContent.tsx"]
    GC["islands/GuestCheckout.tsx"]
    BN["islands/BuyNowLandingForm.tsx"]
  end

  RL --> HDR["components/shell/Header.astro"]
  HDR --> SE
  RL --> CD
  RL --> MM
  HOME & CAT & COL --> PC["components/product/ProductCard.astro"]
  PC --> AB
  PDP --> PG
  PDP --> VS
  CARTP --> CC
  CHECKOUT --> GC
  BUY --> BN
```

## 6. Component hierarchy under `RootLayout.astro`

```mermaid
flowchart TD
  RL["src/layouts/RootLayout.astro"]
  RL --> HD["components/shell/Header.astro"]
  HD --> BL["components/BrandLogo.astro"]
  HD --> SE["islands/Search.tsx · client:idle"]
  RL --> CR["components/shell/CategoryRail.astro"]
  RL --> SLOT["slot: the page"]
  RL --> FT["components/shell/Footer.astro"]
  RL --> BNA["components/shell/BottomNav.astro"]
  RL --> CD["islands/CartDrawer.tsx · client:idle"]
  CD --> CI["islands/CartImage.tsx"]
  RL --> MM["islands/MobileMenu.tsx · client:idle"]
  RL --> TO["components/primitives/Toast.astro"]

  SLOT --> PC["components/product/ProductCard.astro"]
  PC --> PI["components/product/ProductImage.astro"]
  PC --> PR["components/product/PriceDisplay.astro"]
  PC --> SB["components/product/StockBadge.astro"]
  PC --> AB["islands/AddToCartButton.tsx · client:idle"]
  SLOT --> PU["components/product/PurchaseInfo.astro"]
  PU --> DN["components/primitives/DeliveryNotes.astro"]
  SLOT --> OC["components/product/OtherCollections.astro · 9 pages"]
  SLOT --> PHT["components/product/PhotoCredit.astro · 6 pages"]
  SLOT --> CI2["components/product/CollectionIntro.astro"]
  SLOT --> SZG["components/product/SizeGuide.astro"]
  SLOT --> PE["components/blog/PostEntry.astro"]
```

## 7. Request lifecycle: placing an order (`src/pages/api/checkout.ts`)

```mermaid
sequenceDiagram
  autonumber
  actor C as Shopper
  participant GC as islands/GuestCheckout.tsx
  participant API as POST /api/checkout
  participant T as lib/turnstile
  participant ID as IDEMPOTENCY_DO (lib/do-client)
  participant D1 as D1 (env.DB)
  participant CD as CART_DO
  participant FR as lib/fraud
  participant IV as VARIANT_INVENTORY_DO (lib/inventory)
  participant PAY as lib/integrations/payments
  participant Q as src/queues/consumers

  C->>GC: fill the form, Place order
  GC->>API: Idempotency-Key + cookie zb_cart_sid
  API->>API: assertNoClientMoneyTrust
  API->>CD: fetch https://do/get
  CD-->>API: cart items (source of truth)
  API->>T: verifyTurnstile
  API->>ID: doPeek(key, payloadHash)
  ID-->>API: new, replay or processing
  API->>D1: checkIdempotency, read prices from D1
  API->>ID: doClaim
  API->>D1: claimIdempotency
  API->>D1: applyCouponAtomic (if a coupon)
  API->>D1: getVatRatePercent, calculateVatPaisa
  API->>API: calculatePrepayment, checkCodLimits
  API->>FR: checkFraudBD, decideFraudRisk
  API->>IV: reserveVariants
  IV-->>API: a reservationId per line
  API->>D1: insertReservedOrderWithRetry (orders, order_items)
  API->>D1: upsertCustomerFromOrder
  opt an advance payment is due
    API->>D1: INSERT payments (created)
    API->>PAY: createPaymentCheckout
    API->>D1: UPDATE payments (pending or failed)
  end
  API->>D1: completeIdempotency
  API->>ID: doComplete
  API->>Q: enqueueOrderEmail, enqueueFraudAudit
  API-->>GC: 201 order_number, checkout_url
  GC-->>C: Order placed
```

## 8. Request lifecycle: the cart stays in step

```mermaid
sequenceDiagram
  actor C as Shopper
  participant I as islands: CartDrawer, CartContent, AddToCartButton
  participant H as hooks/useLocalCart.ts
  participant LS as localStorage zb_cart_v68a
  participant CS as lib/cart-store.ts
  participant API as /api/cart
  participant DC as lib/do-client.ts
  participant DO as CART_DO

  C->>I: Add to cart
  I->>H: useLocalCart
  H->>LS: writeCart
  H--)I: event zb-cart-updated
  H->>CS: syncCartToServer
  CS->>API: POST /api/cart
  API->>DC: doAddToCart, doChangeCartQuantity, doRemoveFromCart
  DC->>DO: stub.fetch
  DO-->>DC: cart state
  DC-->>API: ok
  API-->>CS: the cart
  CS->>API: GET /api/cart (fetchCartFromServer)
  API->>DC: doGetCart
  DC->>DO: resolveCartStub, fetch
  DO-->>CS: cart
  C->>I: Clear cart, or the order is placed
  I->>H: clear
  H->>CS: clearCartEverywhere, no version claimed
  CS->>API: POST /api/cart clear
```

## 9. Commerce domain model (`src/db/schema`)

Six references are declared with `.references()` in `catalog.ts` and five in `staff.ts`.
The order, payment, checkout, cart and POS tables carry no declared foreign keys; they
link by `*_id` columns. Both kinds are drawn and labelled.

```mermaid
erDiagram
  categories ||--o{ products : "category_id, logical"
  products ||--|{ product_variants : "product_id, declared"
  products ||--o{ product_images : "product_id, declared"
  product_variants ||--o| inventory_items : "variant_id, declared"
  product_variants ||--o{ inventory_baseline : "variant_id, declared"
  product_variants ||--o{ stock_adjustments : "variant_id, declared"
  product_variants ||--o{ low_stock_alerts : "variant_id, declared"
  product_variants ||--o{ stock_reservations : "variant_id, logical"
  product_variants ||--o{ order_items : "variant_id, logical"
  product_variants ||--o{ invoice_items : "variant_id, logical"
  orders ||--|{ order_items : "order_id, logical"
  orders ||--o{ order_status_history : "order_id, logical"
  orders ||--o{ payments : "order_id, logical"
  orders ||--o{ stock_reservations : "order_id, logical"
  orders ||--o{ return_requests : "order_id, logical"
  orders ||--o{ fraud_checks : "order_id, logical"
  orders ||--o| checkout_idempotency : "order_id, logical"
  payments ||--o{ payment_events : "payment_id, logical"
  invoices ||--|{ invoice_items : "invoice_id, logical"
  invoices ||--o{ invoice_payments : "invoice_id, logical"
  payments }o--o| invoices : "payments.invoice_id, logical"
```

## 10. Service boundaries: one Worker, four ways in

```mermaid
flowchart LR
  REQ["HTTP request"] --> W["src/entry-cloudflare.ts: fetch"]
  W --> AH["@astrojs/cloudflare entrypoints/server"]
  AH --> MW["src/middleware.ts"]
  MW --> PG["src/pages: prerendered and on-demand"]
  W --> CSP["lib/security/csp: generateStaticPageCSP, generateStaffCSP"]

  CRON["crons: */5, */15, hourly"] --> S["entry-cloudflare.ts: scheduled"]
  S --> CD["lib/cron-dispatch.ts: dispatchCron"]
  QS["queues: payment-webhooks, order-emails,<br/>image-processing, fraud-audit, d1-backup, cart-activity"] --> Q["entry-cloudflare.ts: queue"]
  Q --> QC["src/queues/consumers.ts"]

  PG --> D1[("D1: DB")]
  PG --> R2[("R2: MEDIA, BACKUPS, LOGS,<br/>EMAIL_TEMPLATES, REPORTS")]
  PG --> KV[("KV: CACHE, SESSION")]
  PG --> DO["Durable Objects:<br/>VARIANT_INVENTORY_DO, CART_DO, IDEMPOTENCY_DO,<br/>DIRECT_CHECKOUT_DO, PROVIDER_HEALTH_DO,<br/>AI_BUDGET, INVOICE_COUNTER_DO"]
  DO --> D1
  QC --> D1
  QC --> R2
  CD --> D1
```

The public API is 25 routes under `src/pages/api` (checkout, cart, buy-now, payments, orders,
me, public, search, stock, fraud, analytics); the staff API is 58 more under `src/pages/api/staff`.

## 11. Dependency map: shopper-facing code and `src/lib`

Numbers after a module are how many files import it.

```mermaid
graph LR
  subgraph CLIENT["Shopper-facing code"]
    GC["islands/GuestCheckout.tsx"]
    CC["islands/CartContent.tsx"]
    CD["islands/CartDrawer.tsx"]
    BN["islands/BuyNowLandingForm.tsx"]
    H["hooks/useLocalCart.ts"]
    PG["pages: about, buy-now, footer script"]
  end

  subgraph PURE["Pure libs, used on client and server"]
    MONEY["lib/money.ts · 25"]
    PUB["lib/public-settings.ts · 12"]
    DEL["lib/delivery-charges.ts · 4"]
    VAT["lib/vat.ts · 6"]
    PHONE["lib/phone.ts · 17"]
    MAIL["lib/email-address.ts · 5"]
    WA["lib/whatsapp-order.ts"]
  end

  subgraph CDL["Client data layer"]
    STORE["lib/cart-store.ts"]
    FUN["lib/funnel-client.ts"]
  end

  subgraph SERV["Server-only"]
    PSDB["lib/server/public-settings-db.ts"]
    CP["lib/checkout-pricing.ts"]
    DOC["lib/do-client.ts · 24"]
    INV["lib/inventory.ts · 10"]
  end

  subgraph HUBS["Imported everywhere, mostly staff and API"]
    ENV["lib/env.ts · 116"]
    RBAC["lib/rbac.ts · 103"]
    DATES["lib/dates.ts · 71"]
    AUD["lib/audit.ts · 55"]
    PII["lib/pii-scrubber.ts · 35"]
  end

  GC --> STORE & MONEY & DEL & VAT & PHONE & MAIL & FUN
  CC --> MONEY & WA & PUB
  CD --> MONEY & PUB
  BN --> MONEY & PHONE & MAIL & FUN
  H --> STORE
  STORE --> MONEY
  PUB --> MONEY & DEL
  PSDB --> PUB
  CP --> MONEY & DEL
  PG --> PSDB & PUB
  APIR["src/pages/api: 83 routes"] --> ENV & RBAC & DATES & AUD & PII
  APIR --> CP & DOC
  INV --> DOC
  INV --> DATES
```

`lib/checkout-pricing.ts` is imported by `api/checkout.ts`, `api/buy-now/submit.ts` and
`api/staff/orders/create.ts`: one pricing rule for all three ways an order is created.

## 12. The review the three scopes ran

Every storefront page (17 routes, the cart and checkout with a real item) was measured in a real
browser at 1440, 768 and 390, in the light and the dark theme, against WCAG 2.2 AA and the
"High" rules UI pro max returns for a storefront. Numbers are from computed styles at rest,
after every reveal animation had finished.

Clean before any change, on every page and width: no control without an accessible name, no
field without a label, no image without `alt`, no skipped heading level, exactly one `h1`, no
horizontal overflow down to 320px, a visible focus ring on about a thousand real Tab stops,
focus moving into the menu and the drawer and returning on Escape, and nothing left hidden
under reduced motion.

What was wrong, and what the fix changed:

| Pair | Light before | Dark before | After |
| --- | --- | --- | --- |
| Cart count: white text on `--brand` | 5.9:1 | 1.99:1, 66 occurrences over 51 page loads | text takes `--bg`: 5.9:1 / 9.0:1 |
| Search placeholder (browser default) | 3.9:1 | 1.32:1 | `--muted`: 4.6:1 / 5.4:1 |
| Field and unpicked-choice border `--line` | 1.26:1 | 1.58:1 | new `--line-strong`: 3.1 to 4.2:1 |
| "Clear cart", `--danger` on a soft surface | 4.39:1 | 3.61:1 | 5.9:1 / 4.9:1 |
| Status text, `--success` ("Valid number") | 3.3:1 | 7.9:1 | 7.1:1 / 7.9:1 |
| Focus scrolled under the phone's bottom bar (390px) | 18 of 684 stops fully hidden, 42 partly | same | 0 of 684 at 390, 0 of 614 at 768 |

Text contrast failures at rest went from 3 (light) and 69 (dark) to 0 and 0.

The changes live in `src/styles/global.css` (three status and neutral tokens moved one step; a
new `--line-strong`; the brand tokens are untouched), in the two badges, the search field, the
field and choice classes, `RootLayout.astro` (a `scroll-padding-bottom` equal to the bar) and
`PurchaseInfo.astro`. Two tests hold the line: `tests/ui-colour-contrast.test.ts` computes every
text and border pair from the real tokens in both themes, and
`tests/storefront-accessibility.test.ts` holds the component rules.

Found in the same review and fixed in the commits that followed:

- Four islands were hydrated by no page: `islands/BottomNav.tsx`, `ThemeToggle.tsx`,
  `PwaInstallHint.tsx` and `BuyNowButton.tsx`, and the `variant="sticky"` branch of
  `AddToCartButton.tsx`. They are deleted, and `tests/storefront-islands.test.ts` now fails
  for any island that nothing reaches.
- Prerendered pages carried a canonical ending in a slash, while every link and both
  sitemaps wrote the address without one. `src/lib/canonical-url.ts` writes the one
  address, and a test holds the layout and the sitemaps to it.
- From 768px to 1399px the header left the search field 51px of room. The tagline and the
  "Call us" words now step aside over that range and return from 1400px, and the placeholder
  says "Search products". Measured at eleven widths.
- The checkout's Place order button was disabled until the form was valid, so a shopper was
  not told what was missing. It is offered from the start; pressed on an empty form it shows
  one list of what is missing, which takes focus and links to each field.
- The toast used the framework's `dark:` palette, 12px text and a close button with no focus
  ring, and put the message in as markup. It now takes the shop's tokens and smallest size,
  the close button shows a ring, and the message goes in as text. Measured in both themes.

Not changed: both `/blog/<slug>` and `/blog/<slug>/` still answer 200. The canonical names
one of them; a redirect would be a routing change and was not asked for.

One lesson for whoever measures next: the site scrolls smoothly, so a focus reading taken right
after a Tab press shows the element mid-flight. The first pass reported focus hidden on the new
build too; waiting for the scroll to settle was what made the number true.

## 13. A real order, placed locally

On 29 December 2026 one cash-on-delivery order went through the built site on this machine:
`ZB-20261229-F6FBDA`, one ZB Kurti Collection (৳2,499) delivered inside Dhaka (৳70), total ৳2,569.
The built site runs with the production settings by design (`astro preview` has no `--mode`, and
the adapter takes the bindings from the build output), so it refuses an order without bot
protection: `503 TURNSTILE_NOT_CONFIGURED`. The order was therefore placed from a build made in
`dev` mode against a copy of the local database: local address, Cloudflare's test site key, no
email key, one request to the fraud service (refused: no key).

What the server wrote, read back from the database: the order (`cod`, `pending_review`,
`fraud_decision review`), its item, a customer, a `complete` idempotency row, a ten-minute stock
reservation (stock 100 → 99), an `order_confirmed` row in `email_log`. The order number and phone
find it again through `/api/orders/track`. Nothing was deployed or written remotely; the build,
the generated files and the test database were restored or removed afterwards.

Three faults came out of it and are fixed in the commits that followed:

- After "Your cart has been cleared" the item came back and the header showed 1. The checkout
  posts the customer's contact first, which moves the server cart to a new version without telling
  the page; the following `clear` claimed the old version, was refused and answered with the
  unchanged cart, which the page wrote back. `clearCartEverywhere()` clears without a version
  claim and ignores answers that started before it (`tests/cart-clear-after-order.test.tsx`).
- `sendTransactionalEmail` wrote the order number into `email_log.order_id`, which refers to
  `orders(id)`. With foreign keys enforced every send failed at the record and the message went
  to the dead letter queue after four attempts. It writes the order id now
  (`tests/order-email-log-order-id.test.ts`). Whether production saw the same failures was not
  checked.
- Cash on delivery is refused above ৳5,000 in total, delivery included, and the shopper only
  learned it after pressing Place order. The setting is public now, stated in the cart drawer, on
  the cart page and under the payment choices, and checkout says when the current total is over
  it (`tests/cod-limit-note.test.ts`). The rule is unchanged.

Still not exercised anywhere in this work: the bot check itself, a real email, online payment,
the fraud service's verdict, iPhone or Safari, the real catalog, and what the scheduled jobs do
with the reservation after ten minutes. Two facts about this machine were left as found:
`npm run dev` answers 404 for its own scripts, and both local databases lack migrations 0076 and
0077.

## 14. A customer's pass over cash on delivery

The catalog the pass ran on is local only. `src/data/local-demo-catalog.ts` defines four demo
products for each of four collections, so each has five with its seeded product, and each shows a
different photo from its collection's album. `scripts/load-local-demo-catalog.ts` writes them into
a local database file (it refuses anything outside `.cloudflare/state` or `.wrangler/state`) and,
with `--snapshot`, rewrites the two local snapshot files the build reads. Bags has no album and
stays empty. Names say what the photo shows, prices are placeholders except the one printed on its
photo (৳1,500), and a deploy rebuilds the snapshot from the shop's database, so the demo products
never leave the machine. Each collection gained a fifth photo.

The pass also found the cart's lines using a photo's storage key as its address, so every line fell
back to "No photo". `CartImage` now resolves the key the way the product cards do.

On 29 December 2026 the built site ran in `dev` mode against a copy of the local database, and six
journeys went through the real server from a phone-sized page: seven orders written, four refused,
the test database removed afterwards.

- One ৳2,499 item, inside Dhaka, cash on delivery: `201`, delivery ৳70, "Order placed!", and the
  cart empty with its badge hidden afterwards.
- One ৳1,500 item to an address in Savar, outside Dhaka: `201`, delivery ৳120, the ৳1,620 the page
  showed.
- One ৳5,999 item: the limit notice was on the page before pressing, then `402 COD_VALUE_EXCEEDED`
  and "This order value requires advance payment. Please pay online to confirm."; the cart stayed.
- Three items, ৳4,898: "Orders of three or more items need a 50% advance", then `402
  PREPAYMENT_REQUIRED`, and the page resent it as half in advance: `201`, advance ৳2,484. The
  payment failed, there being no provider key on this machine, and no payment link was offered.
- A second order from one number went through; the third and fourth were refused with `402
  COD_PHONE_VELOCITY`.
- An empty form showed one list of what was missing and sent nothing.

Found and not changed:

- "Track order" leads to a form that posts to `/api/orders/track`. That answers in JSON, and no
  page script turns the answer into a page, so the customer sees one line of raw JSON.
- The server reads the delivery zone from the address text and ignores the customer's choice. A
  customer who picks "Inside Dhaka city" and gives a Gazipur address is shown ৳1,570 while the order
  records ৳1,620, and the success screen shows no total.
- A refusal is shown next to the Place order button's own section, without focus or scrolling, so
  it is out of view when the sticky button was pressed from higher up the page.
- `/api/products/<slug>/reviews` allows five calls a minute from one address; a shopper who opens
  six products in a minute is refused the sixth. When `/api/cart` itself is rate-limited (120 a
  minute), an add still succeeds on the page and only checkout says "Cart session is required".
- Half in advance could not be taken past the failed payment; online payment needs the provider.

## 15. Approved customer-flow follow-up

The owner approved fixing tracking, delivery-total parity, and server-refusal visibility.
This is the follow-up to section 14, not a change to COD eligibility or payment rules.

- Both lookup pages now use `OrderTrack`: the same phone/order-number API returns a readable
  status, total, and Dhaka-local date on the page. Results and errors take focus. Existing
  payment-outcome notices remain. The older local fixture orders have unnormalized `017…`
  phones, whereas the tracking API looks up normalized `+880…` phones; they were not edited.
- Checkout uses the existing `resolveShippingZone(address)` rule for the displayed area,
  shipping charge, review, and submitted zone. Once an address is entered, area buttons
  display the derived area instead of allowing a contradictory selection. The shared rule
  itself is unchanged, including its outside-Dhaka fallback for unrecognized addresses.
- The checkout API adds `total_paisa` to new-order, post-order-failure recovery, and
  processing-record recovery responses. The success page displays that server total,
  never a total recalculated from the now-cleared cart.
- Every checkout server refusal takes focus, including repeated attempts.

Verification on 29 December 2026:

- New tracking tests were observed failing before implementation. Address parity,
  success-total, refusal-focus, and response-contract tests likewise failed first.
- Both tracking pages were tested in a real browser at 390px and 1440px with the existing
  normalized local COD order `ZB-20261229-FEDE3D`: readable status, ৳2,569 total, focus on
  the result, no horizontal overflow, and no navigation to a JSON document.
- A copy of the earlier test database was restored only to the local dev binding.
  New COD order `ZB-20261229-037DD2`, Gazipur: pre-submit ৳1,620, API `201` with
  `total_paisa: 162000`, success-page ৳1,620, and persisted delivery ৳120 / total ৳1,620.
  Order status is `pending_review`, not dispatched or delivered. The cart stayed empty.
- A ৳5,999 product received `402 COD_VALUE_EXCEEDED`. Starting at the top of the page,
  the refusal automatically took focus and was wholly visible without a manual scroll;
  the cart retained its item.
- Tracking-page inspect at both widths and static lint of the four changed UI files:
  0 FAIL. Inspect warnings about missing video/motion are intentionally not acted on:
  these are functional lookup forms. Screenshots of tracking, totals, and refusal were opened.
- Fresh-context review caught the processing-record recovery response missing the total;
  a failing regression was added and that path now reads the persisted order total.
- Final full suite: 191 files / 1,359 tests passed; TypeScript check passed.
- Production-mode build passed. The restored production preview at port 4322 passed
  an additional browser smoke: query-prefill, hydration, focused not-found message,
  no JSON navigation, and no uncaught browser exceptions.

The main local database still has its original 15 orders and no foreign-key violations.
The dev test copy has 23 orders (the earlier 22 plus this one), also without foreign-key
violations, and is retained separately. No remote database write, push, deployment,
actual email delivery, payment-provider verification, or parcel dispatch was performed.
Provider-failure messaging and rate-limit policy remain outside this approved patch.

## 16. Master redesign brief follow-up

The owner supplied `Zabir_Boutiques_Master_Redesign_Prompt.md`. The existing Astro/React stack,
routes, APIs, cart/checkout rules and staff panel were kept; the work brings the storefront to that
brief where the earlier redesign still differed. A design-taste direction was dealt
(`uneven-photographs`, seed 845180829), but the attached brief's exact homepage order, split hero and
black footer override the dealt hero/footer slots. The brief's suggested eyebrow was omitted under
the house rule against tiny tracked labels; its ivory palette was kept because the brief names it.

- Tokens now use ivory `#FAF8F3`, surface white, `#050505` signature black, charcoal surfaces and
  royal gold `#D4AF37`; deep gold `#765019` carries light-theme text and champagne `#E9D49A` is the
  dark accent/hover. Primary actions are gold with black text. Storefront controls and media use an
  8px radius instead of pills; product-card actions share one gold treatment.
- Playfair Display and Manrope are self-hosted as variable `woff2` files (38KB and 25KB, Latin
  subsets) with `font-display: swap`; Bengali text falls back to Noto Sans Bengali/system fonts.
  No external font service is contacted.
- The homepage now opens with the 46/54 "Elegance in Every Detail." hero, Explore Collection and
  Visit Showroom actions, and a lime-green dress-form collection photo that no product card on the
  page reuses; a trust strip (nationwide
  delivery rates from settings, cash on delivery, call/WhatsApp support) follows immediately.
  Collections are "Shop by Category"; featured products request the eight the API already returns.
  Hydrated featured cards that cannot be prerendered now carry a View details action.
- The header no longer repeats three category links above the category rail. The rail is one
  scrollable row on phones and wraps from `md` up. The header logo is the original artwork cropped
  to its monogram beside the live store name; the footer is signature black in both themes with the
  monogram in white/gold. The container is 1280px with 20/32/48px gutters.
- `public/assets/logo-dark.jpg` (1200x1200, 81KB) is generated from the untouched transparent
  original on `#050505` and replaces references to the deleted glowing `zabir-logo.jpg` in the
  Organization schema, product Open Graph fallback, service worker and README. The existing PWA
  icons were inspected and kept; the simplified favicon was also kept because the floral monogram
  is not legible at 16px.

Verification on 29 December 2026:

- The ten new brief tests failed before implementation, then passed. Final full suite:
  192 files / 1,369 tests passed; TypeScript check and production build passed.
- Homepage inspect at 390/768/1440px: 0 FAIL. Warnings retained deliberately: the brief's ivory
  palette, the intentionally scrollable phone category row, and no autoplay video. Static lint of
  the changed storefront surfaces (excluding legacy global utilities): 0 FAIL.
- Real-browser screenshots were opened at 320x844 (light), 390 and 1440 (dark), plus dark checkout:
  Playfair/Manrope loaded, no horizontal overflow, no console errors, and the 320px first screen
  shows the headline with both actions. The inspector's 320px probe uses a 200px-tall viewport, so
  its no-title finding there does not describe a real phone viewport.
- Generated CSP hash files were restored to their committed state after the local build; the deploy
  build regenerates them. No order was placed and no message was sent during this pass.

Left uncommitted and untouched: the deleted `public/assets/zabir-logo.jpg` (already absent when
this pass began) and, appearing during the pass, the deleted 8.9MB `Zabir Boutiques logo HD.png`
beside a new compressed normalized copy. Those are separate asset work, not part of these commits.
Nothing was pushed or deployed.

## 17. Mobile e-commerce optimization follow-up

The owner supplied `Zabir_Boutiques_Mobile_Ecommerce_Optimization_Prompt.md`. It takes precedence
for mobile layout only; the desktop V2 design, routes, APIs and business rules are unchanged.

- The `<header>` element itself is now the sticky bar on phones (`#sticky-header-bar`, `md:static`
  on desktop). Nesting the sticky element inside a short header trapped it, which the first browser
  check caught (`barTop` far above 0); as a direct child of the page it sticks, and a scroll script
  sets `data-compact` past 160px to hide the search row under 768px so the stuck bar is one row
  tall. Focusing the search field clears compact again. The announcement strip scrolls away.
- The monogram shows on phones too (it was `sm`-only); the store name steps aside under 360px and
  the header theme button under `sm`, because the drawer now carries the theme control (the brief's
  menu-drawer requirement) with the same stored preference. Light-theme logo stays fully black per
  the owner's later instruction, which overrides the brief's no-recolour line for the header mark.
- Page gutters are 16px below `md` (the mobile brief takes precedence over the V2 20px), section
  spacing is `py-8` on phones, and section headings are 24px on phones. The mobile hero image is
  capped at 300px (360px from `sm`) instead of 420px so products arrive sooner; desktop heights
  are unchanged.
- Collections are a snap-scroll row on phones with a partial next tile; Bags, which has no album
  photo, is a tile with a bag glyph on phones and keeps the plain "See all Bags" link on larger
  screens, so the desktop four-column row is unchanged.
- Category pages gain phone-only subcategory chips using the same filed-only rule as the rail and
  the existing `?filter=` mechanism. No current product is filed under a sub-category, so the chip
  row renders nothing today; it appears when the catalog uses sub-categories.
- Search now says "No products found" instead of closing silently, offers a clear button, and
  ignores stale responses when typing quickly. The product gallery shows a polite `1 / n` counter.
  Product-card names are 15px on phones and card actions align across a row.

Verification on 29 December 2026:

- The ten new mobile tests failed before implementation, then passed. Final full suite:
  193 files / 1,379 tests passed; TypeScript check and production build passed.
- Before/after browser passes at 390px (home, category, product, cart, checkout) plus dark home
  and a 1440px desktop regression: no horizontal overflow, no console errors. After scrolling on a
  phone the sticky bar sits at `top: 0` with the search collapsed; at desktop it stays static with
  the search and theme button visible.
- Homepage inspect at 390/1440px: 0 FAIL. Retained warnings: the brief's ivory palette, the
  intentionally scrollable phone rows (category rail and collections), and no autoplay video.
  Static lint of the changed surfaces: 0 FAIL. Screenshots were opened.
- No order was placed. The brief's referenced `.webp` logo authorities do not exist in the
  repository (the actual files are the transparent PNG and the owner's compressed HD PNG, the
  latter still uncommitted separate work from section 16); existing derivatives were kept.

## 18. Final smoke and performance/PWA follow-up

Verified locally on 29 December 2026:

- Mobile work is committed as `f638754` (the earlier conversational commit claim
  had not executed). Separate logo asset edits remain outside these commits.
- Home, Indian Collection, product, empty cart and checkout passed 20 checks:
  390px and 1440px, each explicitly set to light and dark; headings present,
  correct theme, no horizontal overflow or uncaught JavaScript exceptions.
- The existing hero photo now has 720px/1152px WebP derivatives and a matching
  responsive preload. The phone file is 66,912 bytes versus 202,730 bytes for
  the original JPEG (67% smaller); the original remains the fallback.
- Correct PerformanceObserver measurements, with HTTP cache disabled,
  1.6Mbps download, 150ms latency and no CPU throttle: homepage LCP 2.152s
  at 390px and 3.044s at 1440px; CLS 0 and 0.000026 respectively. One prior
  run gave 2.116s/3.032s. These are local lab observations, not field scores.
  Earlier `getEntriesByType` LCP/CLS readings were invalid and are superseded.
- Fonts and external offline CSS/JS are precached. The offline page previously
  had inline CSS blocked by CSP; external assets now render the gold button.
  With both the page and service-worker network disabled, `/about` falls back
  to the styled offline page and API fetches reject. Online recovery passes.
  The worker was registered explicitly for this isolated browser test because
  automatic registration intentionally skips localhost.
- Install-hint visibility avoids inserting above an already-visible footer.
  Simulated prompt choice, `appinstalled`, dismissal and dismissal persistence
  pass. iOS instructions are included; physical iPhone/native installation
  remain untested.
- Full suite: 193 files / 1,379 tests passed. Typecheck and production build
  (`build:skip-snapshots`) passed.

## 19. Staff login redesign

`/staff/login` rebuilt in the storefront's language: tokens imported from
`global.css` + `tokens.css` (ivory ground, ink text, deep-gold accents,
bright-gold action with black text, Playfair Display heading, Manrope
everywhere else, 8px control radius) instead of the page's former
white/system-ui overrides. Composition: a two-panel shell — brand panel
(monogram + wordmark + "Staff portal · Wari, Dhaka") beside the sign-in
card — collapsing on phones to a compact brand header over the card with
16px gutters. Behaviour unchanged byte-for-byte: Turnstile explicit render
(`action: 'staff-login'`), the two-step TOTP flow, idempotency of every
element id/class the scripts bind to, theme pre-apply, and the CSP nonce.
Accessibility: real `h1`, labels bound with `for`/`id`, 16px input text (no
iOS zoom), `aria-live` error regions, visible focus rings, `aria-label`s on
the six digit boxes, `noindex`.

Measured (Edge headless DOM harness, temporary script, removed): at 1440
the card is centered with equal 288px margins beside a 440px brand panel;
at 492 the card keeps equal 46px gutters; inspector `--app`: 0 FAIL at
1440/768/390. Three WARNs, each defended: the cream ground is the brand
token (not a default), the "unused canvas" is the deliberate two-panel
composition, and the 101px "blank band" is the reserved Turnstile widget
slot that fills in production. The full login test files (10 tests) and
`astro check` pass.

## 20. CSP inline delivery rule (staff SSR pages)

Production CSP is hash/nonce-only. Two mechanisms covered inline content:
served-byte hashes (collected from prerendered HTML) and source-scanned
hashes (scripts/csp-hashes-plugin). Middleware preferred served lists
whenever non-empty, which silently dropped the source list — so inline
blocks unique to SSR staff pages were CSP-blocked in production while
looking perfect in dev (e.g. /staff/api-code rendered completely
unstyled, its script dead). Fixes: (1) middleware now unions both lists,
deduped; (2) pages must not rely on it alone — page-level `<style>` goes
to global.css (external), behaviour scripts are `<script is:inline
nonce={cspNonce}>` (verbatim + nonce, the login pattern). Astro-
processed page scripts are inlined transformed, so TS in them must be
stripped by hand before nonce-inlining (packing/slips, packing/courier,
sales/new), and `define:vars` is replaced by a data attribute the script
reads. Component/layout import-scripts are fine (external assets).

## Assumptions and omissions

- Import counts come from static `import` and dynamic `import()` statements in `src/`; re-exports through `src/db/schema/index.ts` are not followed.
- Graph 7 shows the main path of `POST /api/checkout`. Rollback branches (`releaseClaim`, `releaseCouponUsageAtomic`, `releaseReservedVariants`) and lines 168 to 275 (price snapshots, delivery, address parsing) are summarised as "read prices from D1".
- The staff panel (26 page groups, 58 API routes, `StaffLayout.astro`, 22 components, 7 islands) is drawn as one cluster; its internals are not graphed.
- `src/lib/integrations/` (80 files), `src/lib/contracts/` (11) and `src/lib/maintenance/` (10) are named but not expanded.
- Islands are reached: every file under `src/islands` is hydrated by a page or a component, or imported by another island (`tests/storefront-islands.test.ts`).
- `~/.claude/skills` holds 445 folders; the ECC skills drawn are the ones this project used. The rest are not enumerated.
