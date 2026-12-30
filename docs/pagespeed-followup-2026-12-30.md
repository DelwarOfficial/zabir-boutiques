# PageSpeed follow-up — 2026-12-30

## Changes

- Homepage hero: add an 828w WebP and cap desktop `sizes` at 618px; preload and picture candidates match.
- Public fonts and demo/hero photos: one-day cache with revalidation. These names are not content hashes, so year-long immutable caching was rejected.
- Category lead photo and initial product-gallery photo: high fetch priority.
- CWV check: replace the obsolete product slug and fail on non-200 responses.

## Verification

- `npm run typecheck:full`: zero errors.
- `npm test`: 201 files, 1410 tests passed.
- Normal build correctly refused without `CF_D1_READ_TOKEN`.
- `ALLOW_MISSING_SNAPSHOT=1 npm run build`: local snapshot build passed. This is not a production-data build verification.
- Preview on port 4398 served fonts with `public, max-age=86400, must-revalidate`.
- CWV check still fails; thresholds were not raised:
  - Home: 14 inline scripts versus limit 8.
  - Product `/products/bin-sayed-three-piece`: 13 inline scripts; missing responsive srcset.
  - Pakistani collection: 13 inline scripts.
  - All three now return 200 and include a high-priority image hint.

## Measurement limits and remaining work

Earlier session measurements showed production Lighthouse mobile 98 / desktop 100; local preview mobile 90 / desktop 99. Different environments cannot establish a score improvement. Earlier browser resource inspection showed desktop hero selection falling from approximately 134KB to 65KB; mobile retained the 720w candidate.

Next: reduce inline scripts with interaction/CSP regression verification, add real responsive product-photo variants, then repeat identical production measurements after an approved deployment. No production changes or push were performed in this follow-up.
