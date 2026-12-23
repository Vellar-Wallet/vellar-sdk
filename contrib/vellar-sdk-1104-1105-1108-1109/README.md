# Friendbot funding flow, wallet-ready pay button, classic-vs-smart-account comparison, budget-to-maxAmount config

Reference implementations for four issues from this batch, kept inside
`contrib/` per `CONTRIBUTING.md` rule 3 (external PRs may not touch `src/` or
`website/`):

| Issue | Deliverable | Files |
| --- | --- | --- |
| #1104 | Generate a fresh testnet keypair, fund it via the Friendbot helper, and print a ready-to-use x402 config snippet | `friendbot-funding-flow.ts`, `friendbot-funding-flow.test.ts` |
| #1105 | A UI state machine disabling a pay button until the wallet session is ready, with `WalletNotReadyError` as a safety net | `pay-button-wallet-ready-guard.ts`, `pay-button-wallet-ready-guard.test.ts` |
| #1108 | Smart-account path (real, via `createSessionKeySigner`) vs. classic-keypair path (minimal, explicitly out-of-scope stand-in) side by side | `classic-vs-smart-account-comparison.ts`, `classic-vs-smart-account-comparison.test.ts` |
| #1109 | Decimals-aware `maxAmount` helper converting a human-readable budget into an `X402PayOptions` config, for a 7-decimal and a 2-decimal asset | `budget-to-max-amount-config.ts`, `budget-to-max-amount-config.test.ts` |

All four examples are runnable with `npx tsx <file>.ts` and tested with
`npx vitest run contrib/vellar-sdk-1104-1105-1108-1109` (17/17 passing).

## Notes on "helpers added elsewhere in this batch"

- **#1104**: the Friendbot helper is `requestTestnetFunds` in
  `contrib/examples/faucet-helper/index.ts` (already exists).
- **#1105**: `WalletNotReadyError` is exported from `src/client.ts`, thrown by
  `wallet.pay()`/`wallet.agents`/`wallet.policies` before `create()`/`connect()`
  resolves.
- **#1108**: the decision-guide doc is
  `website/content/docs/x402-classic-vs-smart-account.md` (already exists —
  this SDK "intentionally" has no classic-keypair x402 helper; the facilitator
  repo's `examples/buyer-classic.mjs` is the real classic-path reference).
  `classic-vs-smart-account-comparison.ts`'s classic half is a MINIMAL,
  self-contained stand-in (a `Keypair` + payload hash, `{public_key,
  signature}` shape) — explicitly not a copy of, nor a replacement for,
  `buyer-classic.mjs`, and runs in CI (no facilitator-repo dependency) rather
  than being skipped, since it doesn't need one.
- **#1109**: the decimals-aware `maxAmount` helper is issue #981, which (as of
  this PR) is still not in `src/` — only a contrib-local stand-in exists, at
  `contrib/vellar-sdk-1019-1023-1024-1025/max-amount.ts`. This example imports
  that stand-in directly rather than re-implementing it, per that folder's own
  README ("When #981 lands in the SDK, point format-maxamount-roundtrip.test.ts
  at that helper"). When #981 ships in `src/`, this example's import should move
  to the real export.

## Known pre-existing breakage on `dev` (not introduced by this PR)

Same as the companion batch in `contrib/vellar-sdk-1100-1101-1102-1103/`:
`npm run typecheck` already fails on `dev` for unrelated reasons
(`src/session.test.ts:428`, `src/x402-signer.test.ts:330`), and `src/x402-guards.ts`
has a pre-existing broken import (`MEASURED_FEE_BIDS` doesn't exist in
`src/x402-budget-attributes.ts`) that breaks `npx tsx` on any file importing it
(none of this batch's files do) but does not affect `vitest`.
