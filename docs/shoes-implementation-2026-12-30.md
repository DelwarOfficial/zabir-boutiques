# Shoes category implementation

## Approved brief
Add an empty Shoes category immediately after Bags, the supplied women's size reference, explicit size selection, and size/colour stock handling through existing product infrastructure. Draft exchange terms for owner review only. Local commits; no production writes, deployment, or push.

## Plan
1. Category: shared taxonomy and snapshot compatibility, empty category page, footer and navigation, category-only migration for staff assignment.
2. Guide: exact source data and accessible table, measurement instructions, contextual links; unpublished policy draft with unresolved owner decisions.
3. Commerce: reuse variant inventory; require an explicit available shoe size, invalidate impossible size/colour pairs, route quick-add to selection, prevent direct-buy default-size bypass. Verify persisted order labels and packing visibility.
4. Verification: focused regressions, full tests/typecheck/local build, real-browser empty state and chart checks; fresh final review and local commits.

## Decisions
- Reuse `product_variants` and `inventory_items`; no parallel shoe inventory system.
- Keep shoe size names as supplied by the merchant, not inferred EU/UK conversions.
- Include Shoes in the storefront even when a pre-migration category snapshot omits it; staff assignment requires the category migration.
- Keep policy draft under `docs/`, not published customer terms.

## Progress
- Category, size guide, explicit selection, direct-buy guard, staff validation, packing list done.
- Verification: 1426 tests pass (3 consecutive full runs), typecheck 0 errors, local build passes.
- Browser: empty Shoes state, chart data exact, desktop/mobile fit, dark theme, Shoes after Bags in nav, tiles and footer.
- Final self-review found and fixed: `buy-now/submit` product-id escape hatch; mobile chart overflow; a leaked fetch stub in my own selector test that broke `guest-checkout` under the full suite.

## Rulings
- Chart stays on `/size-guide#shoes` rather than a separate page: reuses the existing guide layout and tab styling.
- The apparel "We exchange it" wording is unchanged; the buy-now page only swaps that line for shoes, because footwear terms are still a draft.
- A shoe product's add-to-cart and buy buttons render disabled until a size is chosen, so no script is needed for the locked state.
- Size and colour are both required for shoe variants; the brief named size, but colour is what the variant stock model keys on.

## Not verified
- Logged-in staff screens (ProductForm, packing queue) render only in a browser with a Turnstile secret; covered by typecheck and tests, not visually.
- The category migration was exercised on an in-memory database only, never applied to local or production D1.
- No real shoe product exists, so the live purchase path was not walked end to end.
