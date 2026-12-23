# Balances subpath: bundle guarantee, rpcUrl validation, multi-asset batching, and a decision guide

Reference implementations for four `vellar-sdk` issues, kept inside `contrib/`
because external PRs may only change that directory (`CONTRIBUTING.md` rule 3).
Anything the issues need outside `contrib/` is prepared as a patch in
[`proposed/`](proposed/), verified to apply cleanly to `dev`.

| Issue | Deliverable | Files |
| --- | --- | --- |
| #1018 | Bundles a consumer of `vellar-sdk/balances` alone with esbuild, asserts no `@stellar/stellar-sdk` code is in the output, and enforces a 2,048-byte ceiling | `balances-bundle.ts`, `balances-bundle.test.ts`, `fixtures/consumer-balances-only.ts`, `fixtures/consumer-rpc-reader.ts` |
| #1020 | `createRpcBalanceReader` rejects a malformed `rpcUrl` at construction with a named `InvalidRpcUrlError` | `rpc-url-validation.ts`, `rpc-url-validation.test.ts` |
| #1021 | `createBalanceService().getBalancesBatch` aggregates several assets and attributes each balance correctly | `balance-service-multi-asset.test.ts` |
| #1022 | Decision guide for `vellar-sdk/balances` versus `vellar-sdk/rpc`, kept in sync with the real exports | `proposed/choosing-balances-or-rpc.md`, `choosing-balances-or-rpc.test.ts` |

```sh
npx vitest run contrib/vellar-sdk-1018-1020-1021-1022
```

Everything is hermetic: no network, no build step. Construction tests use the real
`@stellar/stellar-sdk` and never touch the network.

## Findings

- **#1018.** `vellar-sdk/balances` already bundles to 1,063 bytes minified (1,061 from
  the built `dist/balances.js`) with zero dependencies. The ceiling is 2,048 bytes.
  The fixture uses `export *` so tree-shaking cannot hide a heavy import added later.
  A positive control bundles `vellar-sdk/rpc` and requires stellar-sdk to show up
  (about 190 modules, about 370 KB minified), so the check can actually fail. The
  `dist` variant of the test runs automatically once `npm run build` has produced
  `dist/balances.js`.
- **#1020.** A malformed `rpcUrl` already fails at construction, but with an unrelated
  message: `""`, `"not a url"` and `"https://"` throw `TypeError: Invalid URL`;
  `"localhost:8000"` and `"ftp://..."` throw "Cannot connect to insecure Soroban RPC
  server", which points at the wrong problem. `InvalidRpcUrlError` (modelled on
  `X402NotConfiguredError` / `assertValidX402RpcUrl`) replaces all of them with one
  message that names the value and the expected shape. The set of rejected URLs does
  not change, only the error. Credentials embedded in the URL are redacted from the
  message.
- **#1021.** The batching capability already exists (`getBalancesBatch`, backed by
  `fetchBalancesBatch`), so no new code is needed, only the missing multi-asset test.
  Known limitation, documented and tested: "batched" means one service call, not one
  reader call. `BalanceReader` only has `getTokenBalance`, so N assets issue N
  concurrent reads. Verified by mutation: attributing every result to the first token
  fails 10 of the 21 tests, and reading serially fails the concurrency test.
- **#1022.** The guide's table, snippets, numbers and cross-links are all checked
  against the real modules by `choosing-balances-or-rpc.test.ts`, so the page cannot
  drift from the SDK.

## Applying the `proposed/` changes (maintainer)

```sh
git apply contrib/vellar-sdk-1018-1020-1021-1022/proposed/src-balances-rpc.patch      # #1020: InvalidRpcUrlError + createRpcBalanceReader comment
git apply contrib/vellar-sdk-1018-1020-1021-1022/proposed/src-balances-comment.patch  # #1021: createBalanceService comment (batch interface and return shape)
git apply contrib/vellar-sdk-1018-1020-1021-1022/proposed/website-docs.patch          # #1018 + #1022: advanced.md, the new guide page, registry entry, snippet check
```

After `src-balances-rpc.patch`, point `rpc-url-validation.test.ts` at
`../../src/balances-rpc` (it exports `InvalidRpcUrlError`, `assertValidRpcUrl` and
`createRpcBalanceReader`) and delete `rpc-url-validation.ts`. The same 22 tests pass
unchanged against the patched source. `website-docs.patch` also adds the new page to
`scripts/check-doc-snippets.mjs`; its four snippets typecheck against the current
source. `InvalidRpcUrlError` is exported from `vellar-sdk/rpc` automatically, because
`rpc.ts` does `export * from "./balances-rpc"`.

The guide page's tests read `proposed/choosing-balances-or-rpc.md`. Once the page is
live, move that test to read `website/content/docs/reference/choosing-balances-or-rpc.md`.

## State of `dev` when this was written

These are not caused by this change (it only adds files under `contrib/`), but they
affect how much of the wider suite can run:

- `npm run build` fails: `src/x402-guards.ts` imports `MEASURED_FEE_BIDS` and
  `MeasuredPaymentType`, which `src/x402-budget-attributes.ts` does not export.
- `tsc --noEmit` and `npm test` hit syntax errors in `src/x402-signer.ts`,
  `src/x402-signer.test.ts` and `src/session.test.ts`.
- `src/tx-rpc.ts(102)` reports `Transaction.fromXDR` missing on the installed
  `@stellar/stellar-sdk` 16.2.0 types.

All 76 tests in this folder run without any of those files.
