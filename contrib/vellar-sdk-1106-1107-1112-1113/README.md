# Batch: #1106, #1107, #1112, #1113

| Issue | Deliverable | Files |
| --- | --- | --- |
| #1106 | CI/local check that every batch's contrib example files typecheck and their tests pass | `check-batch-examples.mjs`, `check-batch-examples.test.ts`, `proposed-ci-job.patch` |
| #1107 | README index listing every contrib example added in this batch alongside the feature it demonstrates | This file's table below, plus the updated top-level `contrib/README.md` index |
| #1112 | Combined XLM + testnet USDC funding setup for the deployed demo seller, using the documented two-step flow | `combined-funding-setup.ts`, `combined-funding-setup.test.ts` |
| #1113 | Demo-seller payment helper returning the standard `X402Settlement` shape | `demo-seller-payment-helper.ts`, `demo-seller-payment-helper.test.ts` |

## #1107 index: examples in this folder

| File | Feature demonstrated |
| --- | --- |
| `combined-funding-setup.ts` | Friendbot XLM funding + `changeTrust`/`pathPaymentStrictReceive` testnet USDC acquisition in one call, per `website/content/docs/facilitator.md` |
| `demo-seller-payment-helper.ts` | Minimal payment helper returning the real `X402Settlement` shape (stand-in; see Caveats) |
| `check-batch-examples.mjs` | Discovers every `contrib/vellar-sdk-11xx-...` batch folder, typechecks its example `.ts` files, and runs its tests |

See `contrib/README.md` for the index across all batches in this repo.

## Notes on helpers added elsewhere in this batch

All four issues are satisfied using already-shipped `src/` exports and already-written
`website/` docs (reused, not duplicated):
- `requestTestnetFunds` (`contrib/examples/faucet-helper`)
- `X402Settlement`, `X402PayOptions` (`src/x402-types.ts`)
- The documented two-step testnet USDC flow (`website/content/docs/facilitator.md`)

`demo-seller-payment-helper.ts` is a contrib-local stand-in: the real "demo-seller
integration helper" is theladyanina's #1110/#1111, not yet implemented as of this PR.
Once that lands in `src/` or `contrib/`, this stand-in can be pointed at it.

## Known pre-existing breakage on `dev`

- `src/x402-guards.ts` imports `MEASURED_FEE_BIDS`/`MeasuredPaymentType` from
  `src/x402-budget-attributes.ts`, which only exports `MEASURED_MAX_TX_FEE_STROOPS`/
  `MeasuredFeePaymentType`. This breaks `npx tsx` on any file importing `x402-guards.ts`
  but does not affect `vitest` (its transform doesn't enforce named-export existence).
- `npm run typecheck` already fails on `dev` due to unrelated syntax errors in
  `src/session.test.ts:428` and `src/x402-signer.test.ts:330` (confirmed untouched by
  this PR via `git diff upstream/dev`).

## Test plan

`npx vitest run contrib/vellar-sdk-1106-1107-1112-1113` — 17/17 passing.
Both example `.ts` files typecheck cleanly via
`npx tsc --noEmit --skipLibCheck --module ESNext --moduleResolution Bundler --target ES2022 <file>`.

## Caveats

- `demo-seller-payment-helper.ts` is an explicitly-disclosed stand-in pending
  theladyanina's #1110/#1111.
- The new CI step proposed in `proposed-ci-job.patch` is left as a patch, not applied
  to `.github/workflows/ci.yml`, per `CONTRIBUTING.md` rule 3 (external PRs stay inside
  `contrib/`).
