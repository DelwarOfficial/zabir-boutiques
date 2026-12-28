# Cart + Sell Landing (/checkout upgrade) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline, as this session runs) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the existing `/checkout` page into a `/buy-now`-style single-scroll cart + sell landing, fixing two real bugs (coupon field mismatch, missing VAT in displayed total) and the cart version-conflict failure, with server-cart reconciliation on load.

**Architecture:** `GuestCheckout` island stays the engine (submit, Turnstile, idempotency, 402 flow unchanged). Work: cart-API version passthrough (route-level fix), a pure reconciliation helper, VAT-aware totals fed from `checkout.astro`, and a single-scroll restyle. No changes to `/api/checkout` or the buy-now flow.

**Tech Stack:** Astro 7 + React islands, Tailwind tokens, Vitest + @testing-library (file-content tests are repo precedent for static markup), Cloudflare D1/DO.

**Spec:** `docs/superpowers/specs/2026-12-28-cart-sell-landing-design.md`

## Global Constraints

- No changes to `/api/checkout` or `/api/buy-now/*`. One additive change allowed in `/api/cart/index.ts` POST response (`currentVersion` passthrough + 409 self-heal) per design F7.
- No `<style is:inline>` on the page (production CSP style-src has no `unsafe-inline`); Tailwind token classes only (design F11).
- Demo/unknown variants (`var-fb-look-*`, `var-fb-album-*`, or any variant absent from D1) must never reach an order: server cart removes them on load (design F2).
- Never call `replace_all` (design F3). Server cart is source of truth; local cart only seeds it when the server cart is empty.
- Quantity steppers clamp to `availableQuantity` (design F13). No free-shipping progress bar.
- Zone selector labeled "estimated" — server derives the charged zone from the address (design F10).
- Keep: email required, idempotency key minted once per attempt (`idempotencyKeyRef`), Turnstile widget when `turnstileSiteKey` present.

## Review Focus

- **Unknown-variant deadlock:** server cart contains a variant deleted from D1 → checkout must not become an invisible 409 loop. Test: `reconcileCartState` unit test (Task 3) + reconciliation wiring file-content assertion.
- **Destructive sync:** empty/purged localStorage must never wipe a populated server cart. Test: `reconcileCartState` unit test (Task 3).
- **Version conflict loop:** mutations with unknown version must self-heal, not 409-forever. Test: route fix file-content test (Task 1) + browser QA (Task 5).
- **Coupon silently dropped:** payload field must be `coupon_code`. Test: Task 2 file-content test.
- **Total mismatch (VAT):** displayed total includes VAT at the server's rate semantics. Test: Task 3 unit test using the same `calculateVatPaisa` as the server.

---

### Task 1: Cart API version passthrough (fix F7 root)

**Files:**
- Modify: `src/pages/api/cart/index.ts` (POST response block, lines ~176-193)
- Test: `tests/cart-version-passthrough.test.ts`

**Interfaces:**
- Consumes: `cartData` JSON from CartDO `{ ok, cart: { items }, currentVersion?: number }`; 409 conflict body also carries `{ cart, currentVersion }`.
- Produces: POST `/api/cart` JSON now includes `currentVersion?: number`; a DO 409 that still carries a cart becomes `200 { ok: true, items, sessionId, currentVersion }` (client self-heals) instead of `502`.

- [ ] **Step 1: Write the failing test** — file-content assertions (repo precedent: `tests/pwa.test.ts`):

```ts
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const route = readFileSync('src/pages/api/cart/index.ts', 'utf8');

describe('cart API version passthrough', () => {
  it('returns currentVersion from the DO in the POST response', () => {
    expect(route).toContain('currentVersion');
    expect(route).toMatch(/Response\.json\(\{\s*ok:\s*true,\s*items,\s*sessionId,\s*currentVersion/);
  });
  it('self-heals a DO 409 that still carries a cart (200 + enriched items + version)', () => {
    expect(route).toMatch(/CART_VERSION_CONFLICT/);
  });
});
```

- [ ] **Step 2: Run** `npx vitest run tests/cart-version-passthrough.test.ts` — Expected: FAIL (no `currentVersion` in POST response today).
- [ ] **Step 3: Implement** — in the POST handler after parsing `cartData`: read `const currentVersion = (cartData as { currentVersion?: number }).currentVersion;`; when `!cartData.ok` and the body contains `CART_VERSION_CONFLICT` with a `cart`, fall through to the normal enriched response (200) instead of 502; include `currentVersion` in the success `Response.json`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `fix: pass cart DO currentVersion through /api/cart and self-heal version conflicts`

### Task 2: Coupon field fix (F8)

**Files:**
- Modify: `src/islands/GuestCheckout.tsx:163`
- Test: `tests/checkout-coupon-field.test.ts`

**Interfaces:**
- Consumes: server contract `parseCheckoutCart` reads `body.coupon_code` (`src/lib/checkout-pricing.ts:61`).
- Produces: checkout payload uses `coupon_code`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const src = readFileSync('src/islands/GuestCheckout.tsx', 'utf8');

describe('checkout coupon payload', () => {
  it('sends coupon_code (the field parseCheckoutCart reads), not couponCode', () => {
    expect(src).toContain('coupon_code: couponCode || undefined');
    expect(src).not.toContain('couponCode: couponCode || undefined');
  });
});
```

- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** — change the payload field in `submitCheckout`.
- [ ] **Step 4: Run** — Expected: PASS. **Step 5: Commit** `fix: send coupon_code so checkout applies coupons`

### Task 3: VAT-aware totals (F9)

**Files:**
- Modify: `src/pages/checkout.astro` (load goods VAT rate like it loads delivery fees)
- Modify: `src/islands/GuestCheckout.tsx` (new prop `vatRatePercent?: number`; VAT line + total in the summary; payload unchanged — server computes VAT itself)
- Test: `tests/checkout-vat-display.test.ts`

**Interfaces:**
- Consumes: `calculateVatPaisa(taxableBasePaisa, ratePercent)` from `src/lib/vat.ts` (same function `/api/checkout` uses, so parity is structural).
- Produces: `GuestCheckout` prop `vatRatePercent?: number`; displayed total = `subtotal + shipping + vat − discount`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { calculateVatPaisa } from '../src/lib/vat';

const astro = readFileSync('src/pages/checkout.astro', 'utf8');
const island = readFileSync('src/islands/GuestCheckout.tsx', 'utf8');

describe('VAT-aware checkout totals', () => {
  it('loads the effective goods VAT rate in checkout.astro', () => {
    expect(astro).toMatch(/tax_rates/);
    expect(astro).toMatch(/vatRatePercent/);
  });
  it('island computes VAT with the canonical function and shows the line', () => {
    expect(island).toContain('calculateVatPaisa');
    expect(island).toMatch(/VAT/i);
    expect(island).toMatch(/vatRatePercent/);
  });
  it('total = subtotal + shipping + vat - discount (floor half-up parity)', () => {
    expect(calculateVatPaisa(123456, 5)).toBe(Math.floor((123456 * 5) / 100 + 0.5));
  });
});
```

- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** — `checkout.astro` mirrors the delivery-fee try/catch to read `getVatRatePercent`-equivalent SQL (reuse `getVatRatePercent` from `src/lib/vat.ts` server-side with `nowSql()`-format date; pass `vatRatePercent` prop). Island: `const vatPaisa = calculateVatPaisa(cart.subtotalPaisa, vatRatePercent ?? 0); const totalPaisa = Math.max(0, addPaisa([cart.subtotalPaisa, shippingPaisa, vatPaisa]) - couponDiscount);` and a VAT row in the summary (hidden when 0).
- [ ] **Step 4: Run** — Expected: PASS. **Step 5: Commit** `fix: show VAT line and VAT-inclusive total on /checkout`

### Task 4: Server-cart reconciliation on load (F2/F3/F7)

**Files:**
- Create: `src/lib/cart-reconcile.ts` (pure helpers)
- Modify: `src/islands/GuestCheckout.tsx` (mount effect calling the helpers through fetch)
- Test: `tests/cart-reconcile.test.ts`

**Interfaces:**
- Produces:
  - `reconcileCartState(local: Array<{variantId: string; quantity: number}>, server: Array<{variantId: string; quantity: number; title?: string}>) => { unknownOnServer: string[]; missingOnServer: Array<{variantId: string; quantity: number}> }` — unknownOnServer = server variants whose `title === 'Unknown'` OR absent from local list; missingOnServer = local items absent on server.
  - `captureCartVersion(data: { currentVersion?: number }): number | null`.
- Consumes: `/api/cart` POST `{action:'get'}` (returns `currentVersion` after Task 1), `action:'remove'`, `action:'add'`; `writeVersion`/`CART_VERSION_KEY` exported from `src/lib/cart-store.ts`.

- [ ] **Step 1: Write the failing tests** (pure units):

```ts
import { describe, expect, it } from 'vitest';
import { reconcileCartState, captureCartVersion } from '../src/lib/cart-reconcile';

describe('reconcileCartState', () => {
  it('flags server items whose title is Unknown as unknownOnServer', () => {
    const r = reconcileCartState([{ variantId: 'a', quantity: 1 }], [{ variantId: 'ghost', quantity: 2, title: 'Unknown' }]);
    expect(r.unknownOnServer).toEqual(['ghost']);
    expect(r.missingOnServer).toEqual([]);
  });
  it('flags server items missing from the local cart as unknownOnServer (stale server rows)', () => {
    const r = reconcileCartState([{ variantId: 'a', quantity: 1 }], [{ variantId: 'a', quantity: 1, title: 'Kurti' }, { variantId: 'b', quantity: 1, title: 'Other' }]);
    expect(r.unknownOnServer).toEqual(['b']);
  });
  it('never seeds when the server cart already has items (no destructive replace)', () => {
    const r = reconcileCartState([{ variantId: 'local-1', quantity: 2 }], [{ variantId: 'srv-1', quantity: 1, title: 'Kurti' }]);
    expect(r.unknownOnServer).toEqual([]);
    expect(r.missingOnServer).toEqual([]);
  });
  it('seeds every local item when the server cart is empty', () => {
    const r = reconcileCartState([{ variantId: 'a', quantity: 2 }, { variantId: 'b', quantity: 1 }], []);
    expect(r.missingOnServer).toEqual([{ variantId: 'a', quantity: 2 }, { variantId: 'b', quantity: 1 }]);
  });
  it('captureCartVersion accepts only finite non-negative numbers', () => {
    expect(captureCartVersion({ currentVersion: 7 })).toBe(7);
    expect(captureCartVersion({})).toBeNull();
    expect(captureCartVersion({ currentVersion: -3 })).toBeNull();
  });
});
```

- [ ] **Step 2: Run** — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `src/lib/cart-reconcile.ts` exactly per signatures; export `CART_VERSION_KEY` and `writeVersion` from `src/lib/cart-store.ts` if not already exported.
- [ ] **Step 4: Wire into GuestCheckout** — mount effect: POST `{action:'get'}` → capture version → for each `unknownOnServer` POST `{action:'remove', variantId}` → if `missingOnServer.length` POST `{action:'add', variantId, quantity}` each → surface a dismissible notice "Removed N unavailable item(s) from your cart" when any removal happened; then `fetchCartFromServer()` to refresh local state. No `replace_all` anywhere.
- [ ] **Step 5: Run** tests + `npm run typecheck` — Expected: PASS. **Step 6: Commit** `feat: reconcile server cart on checkout load without destructive sync`

### Task 5: Single-scroll landing restyle (F10/F11/F13)

**Files:**
- Modify: `src/islands/GuestCheckout.tsx` (JSX restructure only; submit logic untouched)
- Test: `tests/checkout-landing.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 1-4; `cart.items[i].availableQuantity` for clamping.
- Produces: one-scroll layout — (1) heading band with item count, (2) cart review inline (items, clamped steppers, remove, coupon), (3) sell form fields all visible at once (contact, delivery with "estimated" zone label + address-derived note, payment methods, prepayment notice, Turnstile, submit), (4) trust strip; mobile sticky submit bar; right-rail sticky totals (VAT line, estimated delivery).

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const src = readFileSync('src/islands/GuestCheckout.tsx', 'utf8');

describe('single-scroll checkout landing', () => {
  it('removes the 4-step wizard gating', () => {
    expect(src).not.toMatch(/setStep\(/);
    expect(src).not.toContain("step === 0");
  });
  it('clamps steppers to availableQuantity', () => {
    expect(src).toMatch(/availableQuantity/);
  });
  it('labels delivery as estimated (server derives from address)', () => {
    expect(src.toLowerCase()).toContain('estimated');
  });
  it('keeps no inline style blocks (CSP)', () => {
    expect(src).not.toContain('style={{');
    const page = readFileSync('src/pages/checkout.astro', 'utf8');
    expect(page).not.toContain('is:inline');
  });
});
```

- [ ] **Step 2: Run** — Expected: FAIL (wizard present today).
- [ ] **Step 3: Implement** — restructure the JSX into the four sections; delete `Step`/`STEPS`/`step` state; clamp stepper `onClick` with `Math.min(Math.max(1, qty), item.availableQuantity ?? qty)`; "Estimated delivery" label on the zone control plus helper text "Final delivery charge is confirmed from your address"; keep every existing class/token pattern.
- [ ] **Step 4: Run** — Expected: PASS. **Step 5: Commit** `feat: single-scroll cart + sell landing layout on /checkout`

### Task 6: Whole-feature verification

- [ ] **Step 1:** `npx vitest run` — Expected: all pass (962+new).
- [ ] **Step 2:** `npm run typecheck` — Expected: clean.
- [ ] **Step 3:** `npm run build:skip-snapshots` — Expected: Complete!
- [ ] **Step 4:** Browser QA via the TEMP puppeteer rig: `/checkout` at 1440/375 (overflow none, sections render, cart summary visible with empty-cart state, dark mode), plus `/cart`, `/` sanity. Expected: no console errors (except known stroke-width warning).
- [ ] **Step 5:** `git checkout -- src/generated/csp-hashes.ts` (build churn) and final `git status --short`.

## Notes for the executor

- `GuestCheckout.tsx` is ~29KB: read the whole file before Task 5's restructure; keep every handler (`submitCheckout`, `postCheckout`, coupon validation effects) byte-identical except the Task 2/3 diffs.
- Tests directory has React/happy-dom set up, but file-content tests are the repo's precedent for static markup changes — use them where runtime tests would need heavy fetch mocking.
