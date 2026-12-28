# SDD ledger — plan: docs/superpowers/plans/2026-12-28-crm-ecommerce-gaps.md

Phase 1 (Tasks 1-4): complete.
- Task 1 (L5) complete: settings-driven free-delivery threshold (migration 0070 + rollback), calculateDeliveryPaisa waives delivery at/above threshold, /cart progress bar honest (hidden when disabled), checkout display parity. 986/986 green. Ruling: tests/checkout.test.ts's generic makeDb returned 8000 for EVERY key — made key-aware (intent unchanged).
- Task 2 (L1) complete: src/lib/whatsapp-order.ts (pure, Bangla prefilled message, digits extraction), WhatsApp order buttons on /cart + /checkout; unit 4/4. Ruling: test expected unit price instead of line total — test fixed (৳9,700).
- Task 3 (C4) complete: funnel-client (keepalive fetch only — Ruling: happy-dom sendBeacon performs an unawaited internal fetch whose rejection escapes our catch; beacon branch removed), vitals allowlist add_to_cart/begin_checkout/purchase, fired at RootLayout quick-add, AddToCartButton, checkout+buy-now mount & success. 995/995, no unhandled errors. Ruling: two earlier commit-then-fix slips (VAT assertion align, fetch .catch) caught by own suite runs.
- Task 4 (L3) complete: announcement_message/announcement_url public settings + SettingsTabs fields + hidden-default header bar populated by settings script; customer_marketing_consent migration 0071(+rollback); POST /api/me/consent (order-verified phone, rate-limited 10/min); consent checkbox on checkout success. 5/5.
Phase 2 (Tasks 5-6): 
Phase 3 (Tasks 7-9): 
Phase 4 (Tasks 10-12): 
