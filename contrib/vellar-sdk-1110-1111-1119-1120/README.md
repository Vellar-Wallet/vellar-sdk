# Batch: #1110, #1111, #1119, #1120

| Issue | Deliverable | Files |
| --- | --- | --- |
| #1110 | Opt-in integration helper + test exercising the documented demo-seller flow via `wallet.x402.fetch` | `demo-seller-pay.ts`, `demo-seller-pay.integration.test.ts` |
| #1111 | Client helper automating the two-step headless testnet USDC acquisition | `usdc-acquisition.ts`, `usdc-acquisition.test.ts` |
| #1119 | Test that the demo-seller helper respects `maxAmount`/`allowedAssets` guards | `demo-seller-pay.test.ts` (guard-inheritance cases) |
| #1120 | Audit of the documented "vellar-sdk >= 0.4.0" x402 minimum-version claim | `x402-min-version-audit.ts`, `x402-min-version-audit.test.ts` |

## #1110: `demo-seller-pay.ts`

`payDemoSeller(wallet, opts)` calls the real `wallet.x402.fetch` against
`https://vellar-seller-demo.onrender.com/quote` (the documented live demo
seller), adding no transport or guard logic of its own.

`demo-seller-pay.integration.test.ts` is an **opt-in** integration test,
excluded from `npm test` by `vitest.config.ts`'s `**/*.integration.test.ts`
glob, matching the established pattern in
`contrib/vellar-sdk-867-869-870-871/869-local-facilitator-integration`. It
builds a raw ed25519 signer directly (same approach as that sibling test)
and runs `createX402Client` — the exact code path `wallet.x402.fetch`
delegates to (see `src/x402-facade.ts`) — against the real demo seller,
asserting a real settlement transaction hash comes back. Skipped, not
failed, when `VELLAR_X402_SIGNER_SECRET` / `VELLAR_X402_RPC_URL` /
`VELLAR_X402_SIM_SOURCE` are unset, so CI stays green without live network
or funded-account access.

## #1111: `usdc-acquisition.ts`

`acquireTestnetUsdc(deps, opts)` automates the two documented steps
(Friendbot XLM, then `changeTrust` + `pathPaymentStrictReceive` for testnet
USDC against Circle's official testnet issuer). Each step throws a distinct
named error (`FriendbotFundingError`, `UsdcAcquisitionError`) so a caller
can tell which step failed, per the issue's acceptance criteria.

**Overlap note**: issue #1112 in this same 22-issue batch
(`contrib/vellar-sdk-1106-1107-1112-1113/combined-funding-setup.ts`,
a different assigned persona's issue) independently implements the same
documented flow. Both are separate, independent contrib submissions — per
this repo's own convention that one PR never carries another contributor's
commits — so no code is shared between them. A maintainer merging both
should treat this as a known duplication to resolve during integration,
not a defect in either submission.

## #1119: guard-inheritance tests

Added to `demo-seller-pay.test.ts`: `payDemoSeller` with a `maxAmount` below
the mocked client's requirement asserts `MaxAmountExceededError`; with
`allowedAssets` excluding the required asset asserts `DisallowedAssetError`;
and a "never calls fetch twice" test confirms rejection happens before any
retry. `demo-seller-pay.ts`'s own doc comment cross-references
`X402Client.fetch`'s documented guard guarantees rather than restating them.

## #1120: `x402-min-version-audit.ts`

Checked first: no `v0.4.0` git tag exists in this repo (`git tag -l` only
has 0.6.x), and `CHANGELOG.md`'s earliest entry is `0.6.0` — there is no
0.4.0 entry to audit against. Per the issue's own documented fallback, this
module instead audits the CURRENT `wallet.x402` facade for the capability
set (`fetch`, `createPayment`) the 0.4.0 claim promises, and returns the
limitation explicitly (`historicalBaselineVerifiable: false` with a
`limitation` string) rather than silently treating the claim as verified.

## Known pre-existing breakage on `dev`

Same as the other batches in this 22-issue submission:
- `src/x402-guards.ts` imports `MEASURED_FEE_BIDS`/`MeasuredPaymentType` from
  `src/x402-budget-attributes.ts`, which only exports
  `MEASURED_MAX_TX_FEE_STROOPS`/`MeasuredFeePaymentType`. Breaks `tsc`/`tsx`
  on any importer; does not affect `vitest`.
- `src/x402-client.ts:420` has an unrelated pre-existing type error
  (`CatalogEntryUrlClassification` not assignable to
  `CatalogEntryUnverifiableReason`), confirmed via `git diff upstream/dev`
  to predate this PR.
- `npm run typecheck` already fails on `dev` due to unrelated syntax errors
  in `src/session.test.ts:428` and `src/x402-signer.test.ts:330`.

## Test plan

`npx vitest run contrib/vellar-sdk-1110-1111-1119-1120` — 14/14 passing (the
`.integration.test.ts` file is excluded by `vitest.config.ts` and runs only
when its env vars are set).

All non-test `.ts` files typecheck cleanly via
`npx tsc --noEmit --skipLibCheck --module ESNext --moduleResolution Bundler --target ES2022 <file>`.
The integration test file typechecks cleanly too, aside from the two
pre-existing `src/` errors above (unrelated to this PR).
