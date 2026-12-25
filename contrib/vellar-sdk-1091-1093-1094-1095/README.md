# advanced.md error contract, fixture coverage, and the x402 error index (#1091, #1093, #1094, #1095)

Reference implementations for four `vellar-sdk` issues. They live in `contrib/`
because external PRs may only change that directory. The changes these issues
need outside `contrib/` are in [`proposed/`](proposed/) as patches, each checked
to apply cleanly to `dev`.

| Issue | Deliverable | Files |
| --- | --- | --- |
| #1091 | Contract test that runs every advanced.md building-block error condition through the real `createVellarWallet`, `createPasskeyKitConnector`, `createPaymentClient` and `createSessionStore` code paths, plus happy paths | `advanced-contract.test.ts`, `fixtures/error-scenarios.ts` |
| #1093 | Pulls every error-producing condition out of `x402.md`, `advanced.md` and `buyers/spend-controls.md` and checks it against the fixture module's `covers` keys, in both directions | `doc-conditions.ts`, `doc-conditions.test.ts`, `error-scenarios.test.ts` |
| #1094 | Index page listing the 24 x402 and agent-key error classes, each with its triggering condition, enforcement layer and source link. Cross-linked from the three pages and added to the docs nav | `proposed/x402-agent-key-errors.md`, `proposed/website-docs.patch` |
| #1095 | Drift check: every error class in `src/x402*.ts` and `src/agents-facade.ts` needs an index entry, and every entry needs a real class. Includes a deliberately unindexed fixture class to prove the check works, a CONTRIBUTING rule, and a CI step | `error-index.ts`, `error-index.test.ts`, `fixtures/unindexed-src/`, `proposed/contributing.patch`, `proposed/ci.patch` |

```sh
npx vitest run contrib/vellar-sdk-1091-1093-1094-1095
```

The tests are hermetic: no network and no build step. Everything already runs in
CI under `npm test`. `proposed/ci.patch` adds a named step so a failure points
straight at this check.

## How the checks work

- **Condition extraction (#1093).** A page's conditions are every row of a table
  whose first header cell is `Error` (keyed by the row's first cell, for example
  `buyers/spend-controls.md::PaymentRejectedError with policy reason`), plus
  every `SomethingError` identifier anywhere on the page, code blocks included.
  If a fixture is missing for a condition, the test fails. It also fails if a
  fixture names a condition the pages no longer document. On the first run the
  check found a real gap: spend-controls.md mentions `PaymentRejectedError` on
  its own as well as in the "with policy reason" row.
- **Index drift (#1095).** The family is defined by file name: `src/x402*.ts`
  (not tests) plus `src/agents-facade.ts`. The check reports seven kinds of
  problem: `unindexed`, `stale`, `duplicate`, `bad-layer`, `no-condition`,
  `bad-source`, `missing-source`. It reads the published page if it exists and
  falls back to `proposed/x402-agent-key-errors.md` until then. Another test
  keeps the page inside `website-docs.patch` identical to that copy.

## Findings

- **No three-layer page and no `meta.json` on `dev`.** #1094 refers to a
  three-layer enforcement page "from this batch", but no such page exists yet.
  So the index defines the three layers itself (`client`, `facilitator`,
  `on-chain`), consistent with the re-simulation section of x402.md and with
  spend-controls.md. Docs navigation comes from `website/lib/docs-registry.ts`,
  not `meta.json`, so the patch registers the page there.
- **The shared fixture library (#1092) is not merged.** #1093 needs a fixture
  module to check, so `fixtures/error-scenarios.ts` provides one. Each scenario
  runs a real SDK path. When #1092 lands, its entries can take over the
  `covers` keys and the same check applies to them.
- **advanced.md names one error.** The only typed error on the page is
  `WalletNotReadyError`. No "already-confirmed" error exists in `src`:
  `PreparedPayment.confirm()` has no guard against being called twice, so a
  second call signs and submits again. The contract test covers the errors the
  building blocks really throw: `WalletNotReadyError`,
  `WalletNetworkMismatchError`, `PasskeyBrowserRequiredError`,
  `InvalidRecipientError`, `InvalidAmountError`, `FeeSponsorshipConfigError`.
  It also covers `createSessionStore`'s documented non-throw: unreadable storage
  maps to `disconnected`.
- **`FeeExceedsMaximumError` is declared twice**, in `src/x402-client.ts` (the
  class the client throws) and in `src/x402-types.ts`, and the two have
  different constructors. The index links both, and the check requires both
  links.
- **PaymentRejected and FeeExceeds scenarios** use the client's real rejection
  helpers (`extractRejectionReason`, `parseFeeExceedsMaximum`) on a rejected
  response. The full `createX402Client` replay needs a Soroban RPC simulation and
  belongs to the x402.md contract test (#1089).

## Applying the `proposed/` changes (maintainer)

```sh
git apply contrib/vellar-sdk-1091-1093-1094-1095/proposed/website-docs.patch  # #1094: page, nav entry, cross-links
git apply contrib/vellar-sdk-1091-1093-1094-1095/proposed/contributing.patch  # #1095: same-PR index rule
git apply contrib/vellar-sdk-1091-1093-1094-1095/proposed/ci.patch            # #1093 + #1095: named CI step
```

Once the docs patch is applied, the drift check reads
`website/content/docs/reference/x402-agent-key-errors.md` on its own, and the
same tests pass unchanged.
