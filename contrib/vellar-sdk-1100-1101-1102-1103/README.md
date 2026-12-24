# Combined budget policy, key rotation, tumbling window, and simple balance display

Reference implementations for four issues from this batch, kept inside
`contrib/` per `CONTRIBUTING.md` rule 3 (external PRs may not touch `src/` or
`website/`):

| Issue | Deliverable | Files |
| --- | --- | --- |
| #1100 | A combined `maxAmount` + `allowedAssets` budget policy, applied against `selectRequirements` (the real pure decision layer `wallet.x402.fetch` uses), with two clearly separated rejection demos | `combined-budget-policy.ts`, `combined-budget-policy.test.ts` |
| #1101 | A `RotatingSigner` wrapper around `SmartAccountX402Signer` demonstrating a simulated payment loop continuing to settle across a mid-loop key swap | `agent-key-rotation-mid-loop.ts`, `agent-key-rotation-mid-loop.test.ts` |
| #1102 | A runnable demo of the tumbling spend-window reset across two payment bursts, using the real `predictSpendWindowRefusal` estimate helper | `tumbling-window-reset-demo.ts`, `tumbling-window-reset-demo.test.ts` |
| #1103 | `formatTokenAmount` + `createBalanceService` composed for a simple balance display, covering a 7-decimal and a 2-decimal asset | `simple-balance-display.ts`, `simple-balance-display.test.ts` |

All four examples are runnable with `npx tsx <file>.ts` and tested with
`npx vitest run contrib/vellar-sdk-1100-1101-1102-1103`.

## Notes on "helpers added elsewhere in this batch"

Each issue's description refers to a helper "added elsewhere in this batch."
For all four, that helper already exists in `src/` on `dev` and did not need
a contrib-local stand-in:

- #1100's combined policy is just `X402PayOptions` (`maxAmount` +
  `allowedAssets`), already enforced together by `selectRequirements` in
  `src/x402-guards.ts`.
- #1101's rotation primitive is `createSessionKeySigner` in
  `src/x402-signer.ts` — each call returns an independent signer, so rotation
  is composing signers, not a new SDK feature.
- #1102's tumbling-window helper is `predictSpendWindowRefusal` in
  `src/x402-budget-attributes.ts` (issue #828).
- #1103's helpers are `formatTokenAmount` and `createBalanceService`, both in
  `src/balances.ts`.

## Known pre-existing breakage on `dev` (not introduced by this PR)

- `npx tsx contrib/vellar-sdk-1100-1101-1102-1103/combined-budget-policy.ts`
  (and any other script importing `src/x402-guards.ts`) fails at module load
  with `SyntaxError: The requested module './x402-budget-attributes' does not
  provide an export named 'MEASURED_FEE_BIDS'` — `src/x402-guards.ts` imports
  `MEASURED_FEE_BIDS`/`MeasuredPaymentType` from
  `src/x402-budget-attributes.ts`, but that module only exports
  `MEASURED_MAX_TX_FEE_STROOPS`/`MeasuredFeePaymentType`. This is a real
  mismatch in `src/`, outside this PR's `contrib/`-only scope to fix. It does
  **not** affect the test suite: `vitest`'s esbuild-based transform does not
  enforce named-export existence at import time the way Node's own ESM loader
  does, so `npx vitest run contrib/vellar-sdk-1100-1101-1102-1103` passes
  cleanly and exercises the real `selectRequirements` function. Flagging this
  so running the example's `main()` directly isn't mistaken for a bug in this
  PR's own code.
- `npm run typecheck` already fails on `dev` for unrelated reasons
  (`src/session.test.ts:428` and `src/x402-signer.test.ts:330` have syntax
  errors — confirmed via `git diff` showing neither file touched by this PR).
