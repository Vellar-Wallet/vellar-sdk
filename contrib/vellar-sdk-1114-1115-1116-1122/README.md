# Batch: #1114, #1115, #1116, #1122

| Issue | Deliverable | Files |
| --- | --- | --- |
| #1114 | Opt-in end-to-end integration test against the live demo seller, with independent Horizon verification | `demo-seller-e2e.integration.test.ts`, documentation note in `proposed-website-and-contributing.patch` |
| #1115 | Doc page on the demo seller's suitability, limits, and CI-usage guidance | `demo-seller-suitability.md`, integration note in `proposed-website-and-contributing.patch` |
| #1116 | Network guard ensuring the #1114 test never targets pubnet/mainnet | `network-guard.ts`, `network-guard.test.ts` |
| #1122 | CHANGELOG audit cross-referencing the 0.4.0 x402 minimum-version claim | `changelog-x402-version-audit.ts`, `changelog-x402-version-audit.test.ts` |

## #1114: `demo-seller-e2e.integration.test.ts`

An **opt-in** integration test (excluded from `npm test` by `vitest.config.ts`'s
`**/*.integration.test.ts` glob) exercising the full documented demo-seller
flow — funding, discovery, quote, payment — via the SDK's own `createX402Client`
(the same code path `wallet.x402.fetch` delegates to). The resulting settlement
is independently re-verified against Horizon rather than trusted from the
facilitator's own response. Calls `assertTestnetNetwork` (#1116) first, before
reading any secret or making any request. Skipped, not failed, when its env
vars are unset, so CI stays green without live network/funded-account access.

Run locally:
```sh
VELLAR_X402_NETWORK=testnet \
VELLAR_X402_SIGNER_SECRET=<funded testnet secret> \
VELLAR_X402_RPC_URL=https://soroban-testnet.stellar.org \
VELLAR_X402_SIM_SOURCE=<funded classic G-account> \
  npx vitest run contrib/vellar-sdk-1114-1115-1116-1122/demo-seller-e2e.integration.test.ts
```

**Overlap note**: #1110 in this same 22-issue batch (a different assigned
persona's issue, `contrib/vellar-sdk-1110-1111-1119-1120/`) also adds an
opt-in integration helper for the demo seller. That one is a reusable
`payDemoSeller` helper + a narrower settlement-reporting test; this one is
the broader "full flow + independent Horizon verification" end-to-end test
#1114 specifically asks for. Both are separate, independent contrib
submissions (no commits are shared between personas' PRs) and this file is
intentionally self-contained rather than importing that sibling folder's
helper, so it does not depend on a different PR actually landing first.

## #1115: `demo-seller-suitability.md`

Explains the demo seller's intended purpose, cold-start and uptime
limitations, and — directly informing #1114's gating decision — states
plainly that it is appropriate for manual/scheduled use but never as a
required per-PR CI check. `proposed-website-and-contributing.patch` documents
exactly where this lands (no `meta.json` nav file exists under
`website/content/docs/`, so it's proposed as a new section in
`facilitator.md`, cross-linked from `x402.md`, rather than a standalone page).

## #1116: `network-guard.ts`

`assertTestnetNetwork(network)` throws `NotTestnetError` for anything other
than `"testnet"`. `network-guard.test.ts` proves the guard itself works
(including a case that mirrors exactly how the integration test calls it
before touching the network) without needing any live network access, so
this coverage always runs in CI even though the integration test it guards
does not.

## #1122: `changelog-x402-version-audit.ts`

`auditChangelogForVersion(changelogText, version)` parses a `## <version>`
heading out of `CHANGELOG.md` and checks whether that entry's body mentions
x402. Run directly against this repo's real `CHANGELOG.md` in
`changelog-x402-version-audit.test.ts`, it **confirms there is no `0.4.0`
entry at all** — `CHANGELOG.md`'s earliest heading is `0.6.0`, and no `0.4.x`
git tag exists either (same finding independently reached by #1120 in the
sibling `vellar-sdk-1110-1111-1119-1120` folder). Per the issue's own
fallback ("if missing... correct the CHANGELOG entry as part of this
issue"), the correction itself is proposed in
`proposed-website-and-contributing.patch`'s note (left as a patch since
`CHANGELOG.md` is outside `contrib/`) — this module is the reusable check
that would catch future drift once a maintainer applies it, or decides to
retarget the `x402.md` claim at a version that does have an entry.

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

`npx vitest run contrib/vellar-sdk-1114-1115-1116-1122` — 9/9 passing (the
`.integration.test.ts` file is excluded by `vitest.config.ts` and runs only
when its env vars are set). All non-test `.ts` files, and the integration
test file itself, typecheck cleanly aside from the three pre-existing `src/`
errors above via
`npx tsc --noEmit --skipLibCheck --module ESNext --moduleResolution Bundler --target ES2022 <file>`.

## Caveats

- `demo-seller-e2e.integration.test.ts` has not been run against the live
  demo seller in this environment (no funded testnet signer available here);
  verified to typecheck and skip correctly when its env vars are unset.
- `#1115`'s doc content and `#1114`'s `CONTRIBUTING.md` note are left as a
  patch (`proposed-website-and-contributing.patch`) since `website/` and
  `CONTRIBUTING.md` are outside `contrib/`.
