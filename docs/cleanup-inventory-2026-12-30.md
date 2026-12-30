# Cleanup Inventory — 2026-12-30 (Phase 1: inventory only, nothing deleted)

Baseline: **1,445 tracked files / 18.45 MB**. Method: `git ls-files` sizing,
import-specifier greps (whole repo incl. tests), dependency scan, knip
(leads only — knip does not traverse Astro entry points, so every knip hit
below was re-verified by grep). Migrations (79 + 79 rollbacks) are history
and out of scope per task rules.

## SAFE — provably unreferenced / regenerable (~100 files, ~2.0 MB)

| Path | Size | Evidence |
|---|---|---|
| `.wrangler-config/` (95 files) | 1.58 MB | Stale compiled worker output; its own README says "built output … generated at 2026-06-16". Current pipeline outputs to `.cloudflare/output`. Zero references in code/config/scripts. Directory is already in `.gitignore` but was tracked anyway. |
| `public/assets/hero/fb-1501311758845597.jpg` | 383 KB | Byte-identical duplicate (MD5 match) of `public/assets/demo/fb-1501311758845597.jpg`; the hero actually served is `demo/fb-556413466668769.jpg`. Unreferenced anywhere. |
| `db/seed.sql` | 7 KB | Generated output: `scripts/seed.ts` writes it via `generateSQL()` + `writeFileSync`. Regenerate with `tsx scripts/seed.ts`. |
| `terminals/` (2 files) | ~1 KB | Foreign terminal-session state (`cwd: D:\Antigravity\zabir-boutiques`); zero references. |
| `.tmp-launch-dev.ps1`, `.tmp-start-dev.bat` | ~1 KB | One-off launch scripts; zero references. |
| `public/assets/zb-hero.svg` | 1 KB | Unreferenced in code, manifest, and docs. |

## LIKELY — no references found, but intent/dynamic use possible (~462 files, ~11.3 MB)

### Dead code (27 files, 71 KB) — zero import specifiers repo-wide

| Group | Files |
|---|---|
| checkout components | `src/components/checkout/CouponInput.astro`, `OrderSummary.astro` |
| cart/navigation/shell | `src/components/cart/CartItem.astro`, `src/components/navigation/Breadcrumb.astro`, `src/components/shell/ProductGridSkeleton.astro` |
| primitives kit (never adopted; staff has its own ui/ kit) | `src/components/primitives/Badge.astro`, `Button.astro`, `Input.astro`, `Modal.astro`, `Select.astro`, `Spinner.astro` |
| staff ui kit unused | `src/components/staff/ui/Checkbox.astro`, `ConfirmDialog.astro`, `LoadingSkeleton.astro`, `StatusDot.astro`, `Textarea.astro`, `src/components/staff/ui/ConfirmationModal.tsx`, `src/components/staff/sales/OrderFilterPanel.tsx` |
| islands superseded | `src/islands/staff/ProductForm.tsx` (RoleForm/PermissionAssignment are used via RbacManager — kept) |
| libs | `src/db/client.ts` (drizzle client factory, unused), `src/lib/contracts/ai-provider.ts`, `src/lib/contracts/index.ts`, `src/lib/use-staff-fetch.ts`, `src/lib/cache.ts` (superseded by `cache-api.ts`; only a substring false-hit in a test), `src/lib/ai-client.ts` (no importers; `scripts/audit/audit-drift.ts` D-34 reads its text — fix that ref when deleting) |
| integration barrel | `src/lib/integrations/tinify/index.ts` (real impl is `src/lib/tinify.ts`; imagify re-exports deep paths) |
| manual script | `scripts/load-local-demo-catalog.ts` (zero references; manual-run tool) |

### Dependencies (flag only)

| Package | Evidence |
|---|---|
| `@astrojs/partytown` (dep) | Zero references (knip + grep); `astro.config.mjs` integrations = `[react()]` only. |
| `@cloudflare/vite-plugin` (direct devDep) | `@astrojs/cloudflare` already depends on it transitively (verified in its package.json). Direct pin may be redundant — phase-2 uninstall + build proof required before removal. |
| `@types/qrcode` | `qrcode` ships no types; `settings/totp.astro` imports it. Remove only if typecheck passes without. |
| False positives, keep | `@astrojs/check` (astro CLI), `typescript` (tsc CLI), `react-dom`/`@types/react(-dom)` (peers of `@astrojs/react`), `happy-dom` (24 test files use `@vitest-environment happy-dom`), `@testing-library/jest-dom` (10 test files import it). |

### Stale artifacts / tool folders

| Path | Size | Evidence |
|---|---|---|
| `.opencode/skills/**` (376) + `.opencode/command/**` (4) | 1.72 MB | Vendored ECC skill pack. `opencode.json` points at root `skills/` (2 files, kept); identical skills also exist in the machine-global pool (`~/.agents/skills`). Untrack + gitignore if the team standardizes on global skills; keep if the repo must be self-contained for other machines. |
| `ownership-map-out/` (8) + `ownership-sensitivity.csv` | 0.67 MB | Generated co-change/ownership analysis outputs. Referenced only by `docs/security_ownership_map.md`; no regenerator exists in repo. |
| `Zabir_Boutiques_System_Architecture_diagram.html` | 40 KB | Generated diagram; zero references. |
| `.tmp_master_plan.txt` | 78 KB | Raw draft ("PAGE 1" format) vs the curated Master Plan V8 Parts 1–2 in docs (340 KB). Zero references. |
| `prompts/UPGRADE_ASTRO_7.md`, `docs/SIZE_GUIDE_IMPLEMENTATION_PROMPT.md` | 16 KB | One-off agent prompts; both tasks long shipped. |
| `docs/superpowers/**` (4) + `.superpowers/**` (3) | 124 KB | Dated session plans/progress/review artifacts (2026-12-28). |
| `.claude/launch.json`, `.zcode/config.json` | ~1 KB | Single-tool configs; `.zcode` duplicates opencode.json's Astro-docs MCP entry. Untrack candidates. |
| `public/assets/demo/fb-*.jpg` (35 files) | 8.14 MB | Unreferenced in code/manifests (the live hero/demo catalog use other files). Looks like the client's Facebook photo archive — owner decision: keep in repo, move offline, or delete. |
| `public/assets/Zabir Boutiques logo transparent.png` (362 KB), `Zabir-Boutiques-logo-HD.png` (130 KB) | 492 KB | Brand source files, unreferenced in code (themed inline SVG component + `Zabir_Boutiques_logo.svg` are what's served). |

### Knip unverified leads (NOT counted above)

Knip reports 43 unused exports + 34 unused types, but without Astro entry
traversal most are reachable from API routes/pages (e.g. `do-client` cart
functions, island components `AuditLogViewer`/`RbacManager`). Treat as
phase-2 per-export grep work, not deletion candidates yet.

## KEEP (looks dead, actually load-bearing)

| Path | Why it stays |
|---|---|
| `src/generated/csp-hashes.ts`, `csp-served-hashes.ts` | Committed but build-required: build pass 1 imports them before the hash plugin regenerates them (`closeBundle`), so a clean checkout fails without tracked copies. Untracking needs a pre-build stub step (future refactor). |
| `db/migrations/**` (79 + 79 rollbacks) | History per task rules. |
| `skills/`, `skills-lock.json`, `opencode.json` | `opencode.json` → `skills.paths: ["skills"]`. |
| `src/db/schema/*` + `drizzle.config.ts` | drizzle-kit entry points (`schema: './src/db/schema/*.ts'`). |
| `src/lib/integrations/*/errors.ts`, `mock.ts` | Re-exported by client barrels and used (knip noise). |
| `src/lib/maintenance/*`, `src/lib/queue-publisher.ts`, `src/queues/consumers.ts`, `src/lib/cron-dispatch.ts` | Cron/queue entry points wired from `entry-cloudflare.ts`. |
| `scripts/seed.ts` | Canonical seed generator (regenerates `db/seed.sql`). ⚠️ Contains the committed plaintext staff password — rotation/removal is an owner security decision, flagged here, not deleted. |
| `docs/**` decision records | Master Plan V8, implementation logs, ADR-0001, audit designs, launch-readiness — the only record of decisions. |
| `public/assets/**` referenced set | Hero photo (`demo/fb-556413466668769.jpg`), logo SVG, favicons/icons, `offline.*` (service-worker precache). |

## Projected effect if user approves all ticks

- SAFE only: −100 files, −2.0 MB → ~1,345 files / ~16.4 MB
- SAFE + LIKELY: −~562 files, −~13.3 MB → ~883 files / ~5.1 MB (demo photo archive alone is 8.14 MB of that)

## Phase 2 log (approved with REDTEAM conditions, executed 2026-12-30)

Conditions applied: one commit per category; full gates after each
(typecheck:full, npm test, ALLOW_MISSING_SNAPSHOT=1 build); revert the
category if anything breaks; migrations/generated/configs untouched;
pre-cleanup tag `pre-cleanup-2026-12-30` created locally. LIKELY items
were NOT deleted — approval specified no per-group ticks, so only the
SAFE tier was executed.

- `14d81a0` chore(cleanup): remove stale .wrangler-config build output
  — 95 files / 1.58 MB. Gates: typecheck 0 errors, tests 1399 passed, build OK.
- `427c350` chore(cleanup): remove stale session artifacts and duplicate hero asset
  — 6 files: `terminals/` (2), `.tmp-launch-dev.ps1`, `.tmp-start-dev.bat`,
  `public/assets/zb-hero.svg`, `public/assets/hero/fb-1501311758845597.jpg`
  (byte-identical duplicate; demo/ copy retained).
  Gates: typecheck 0 errors, tests 1399 passed, build OK.

Kept despite SAFE classification: `db/seed.sql` (7 KB) — docs reference it
as the apply step (`wrangler d1 execute --file=db/seed.sql`); deleting it
would break that documented flow for negligible gain. Regenerate anytime
with `tsx scripts/seed.ts` if a future cleanup wants it gone together
with a docs update.

Untouched by design: the pre-existing uncommitted `.gitignore` change
(ignores for `.opencode/`, `.superpowers/`, `ownership-map-out/`,
`ownership-sensitivity.csv`) — it belongs to the LIKELY tool-folder
decision, not to these commits. LIKELY groups (dead code 27 files,
partytown dep, demo photo archive 8.14 MB, .opencode vendoring, logo
PNGs, ownership outputs) remain tracked pending explicit per-group approval.
