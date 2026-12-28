# Cart + Sell Landing (/checkout upgrade) — Design

Date: 2026-12-28
Status: Approved by operator (delegated verdict after /REDTEAM review)

## Intent

The operator asked for a "cart + sell landing page" like `/buy-now` (single-scroll
marketing-style checkout) referencing `the-clarify` (The Celeste WooCommerce clone)
for cart-UX patterns. A red-team review established that a functional guest
checkout **already exists** at `/checkout` (`GuestCheckout` island, wired from
BottomNav cart tab, CartDrawer CTA, and the `/cart` page), so the deliverable is
an **upgrade of the existing `/checkout` page into a `/buy-now`-style single-scroll
cart + sell landing** — not a new route.

## Red-team findings folded into this design

Fresh-context adversarial review surfaced 13 issues; all were verified against
code and reconciled:

1. **F1 (Critical):** `/checkout` already exists → reframe: upgrade, don't create.
2. **F2:** `/api/checkout` ignores client items and reads the server CartDO.
   `enrichItems` returns unknown variants with sentinel values instead of
   dropping them; hiding them in UI would deadlock checkout (409
   VARIANT_UNAVAILABLE on an invisible item). → On load, the page reconciles:
   any server-cart item that is unknown locally is removed via `action: remove`.
3. **F3:** `replace_all` is destructive (empty local cart wipes server cart;
   cookie outlives localStorage). → Never `replace_all` on load. Server cart is
   source of truth; local cart only seeds it when the server cart is empty.
4. **F4:** Turnstile is gated on `TURNSTILE_SECRET_KEY` server-side → reuse
   `GuestCheckout`'s existing widget + token flow unchanged.
5. **F5:** Email is required by design (COD >2 items escalates to partial_prepay;
   402 → resubmit flow exists in GuestCheckout) → keep.
6. **F6:** Idempotency key must be minted once and reused across retries → keep
   `idempotencyKeyRef` pattern.
7. **F7:** `useLocalCart` sync sends `clientVersion: -1` which the DO rejects
   (409) — version is never populated client-side. → New sync code captures
   `currentVersion` from cart API responses into `zb_cart_version` and omits
   `clientVersion` when unknown (matches the RootLayout inline-script behavior).
8. **F8 (real bug):** `GuestCheckout` sends `couponCode`; `parseCheckoutCart`
   reads only `coupon_code` → coupons silently ignored. → Send `coupon_code`.
9. **F9 (real bug):** displayed total omits server-side VAT. → `checkout.astro`
   loads the active VAT rate from D1 and the island shows a VAT line so the
   displayed total matches the authoritative total.
10. **F10:** delivery zone is derived from the address server-side; the zone
    selector is an estimate. → Label it "estimated" and show the note.
11. **F11:** do NOT copy `/buy-now`'s `<style is:inline>` block (production CSP
    style-src has no 'unsafe-inline'); styling via Tailwind tokens only.
12. **F12:** demo variant prefixes are `var-fb-look-*` / `var-fb-album-*`.
13. **F13:** clamp quantity steppers to `availableQuantity`; omit the
    free-shipping progress bar (no server-side threshold; `/cart`'s hardcoded
    ৳5000 bar is a pre-existing inconsistency, deferred).

## Goals

- `/checkout` reads and feels like `/buy-now`: one scroll — cart summary (items,
  qty, remove, coupon, estimated delivery, VAT-aware total) → sell form → trust
  strip — Black/Gold/White theme, 320-1440px, dark mode.
- Server-cart reconciliation on load (F2/F3/F7) with clear UI for stale/unknown
  items.
- Zero changes to `/api/checkout` or `/api/cart` server code.

## Non-goals

- No new checkout backend, no buy-now flow changes, no multi-page funnel.
- No free-delivery threshold feature (needs a site_settings key first).

## Approaches considered

- **A (chosen): upgrade `/checkout` UI around the existing `GuestCheckout` engine.**
  All security logic (Turnstile, idempotency, email/402 flow) is already audited;
  work is UI + a reconciliation layer + two bug fixes.
- B: extend buy-now DO session to multi-item — duplicates checkout logic in a
  security-sensitive flow; rejected.
- C: new `/cart-sell` route with fresh form — dead-ends into the same `/api/checkout`
  session contract; rejects itself.
