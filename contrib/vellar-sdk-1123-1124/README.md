# Batch: #1123, #1124

| Issue | Deliverable | Files |
| --- | --- | --- |
| #1123 | Test that `packages/cli` and `packages/mcp-x402-payer` each declare a `vellar-sdk` range satisfying the documented 0.4.0 x402 minimum | `semver-floor.ts`, `dependency-floor-check.ts`, and their `.test.ts` files |
| #1124 | Doc page on what happens to x402 functionality under a mismatched-version workspace | `x402-version-mismatch.md`, integration note in `proposed-website-change.patch` |

## #1123: `semver-floor.ts` + `dependency-floor-check.ts`

`semver-floor.ts` is a minimal, self-contained semver helper (no `semver`
dependency exists in this repo) handling the range forms actually used here
(`^`, `~`, `>=`, `=`, bare version) — anything more complex throws
`UnsupportedRangeError` rather than silently guessing a floor.

`dependency-floor-check.ts`'s `checkDependencyFloor` is pure (takes a
`dependencies` map, no filesystem access) so every outcome — satisfied,
below minimum, missing dependency, unparseable range — is directly unit
testable. `checkWorkspacePackages` reads the two real package.json files
(`packages/cli/package.json`, `packages/mcp-x402-payer/package.json`) and
is itself run in `dependency-floor-check.test.ts` against this repo's
**real** files, confirming both currently satisfy the documented 0.4.0
minimum (`^0.6.2` and `^0.6.1` respectively, as of this PR).

## #1124: `x402-version-mismatch.md`

Explains the concrete failure mode when workspace packages resolve
different `vellar-sdk` versions: the x402 facade is either fully present
(>= 0.4.0) or fully absent (< 0.4.0) — there is no partial/degraded state,
so the observable symptom is a missing `wallet.x402` property on the
package stuck on the older resolution, not a subtly weaker guard. Also
covers detecting an already-resolved mismatch via `npm ls vellar-sdk`,
distinct from what #1123's declared-range check can catch.
`proposed-website-change.patch` documents where this lands (a new section
in `x402.md`, since no `meta.json` nav file exists for a standalone page).

## Known pre-existing breakage on `dev`

Same as the other batches in this 22-issue submission:
- `src/x402-guards.ts` imports `MEASURED_FEE_BIDS`/`MeasuredPaymentType` from
  `src/x402-budget-attributes.ts`, which only exports
  `MEASURED_MAX_TX_FEE_STROOPS`/`MeasuredFeePaymentType`. Breaks `tsc`/`tsx`
  on any importer; does not affect `vitest`.
- `npm run typecheck` already fails on `dev` due to unrelated syntax errors
  in `src/session.test.ts:428` and `src/x402-signer.test.ts:330`.

## Test plan

`npx vitest run contrib/vellar-sdk-1123-1124` — 19/19 passing. Both non-test
`.ts` files typecheck cleanly via
`npx tsc --noEmit --skipLibCheck --module ESNext --moduleResolution Bundler --target ES2022 <file>`.

## Caveats

- `#1124`'s doc content is left as a patch (`proposed-website-change.patch`)
  since `website/` is outside `contrib/`.
- `#1123`'s check validates the *declared range's floor*, not an
  already-resolved lockfile mismatch — `x402-version-mismatch.md` is explicit
  about that distinction and points to `npm ls vellar-sdk` for the latter.
