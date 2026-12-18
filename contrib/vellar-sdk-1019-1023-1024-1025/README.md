# Root-export bundle isolation, rounding consistency, no-trustline zero, and bundle-size docs

Reference implementations for four issues from this batch, kept inside
`contrib/` per `CONTRIBUTING.md` (external PRs may not touch `src/` or
`website/`):

| Issue | Deliverable | Files |
| --- | --- | --- |
| #1019 | Bundle-size verification that a minimal consumer of the root `vellar-sdk` export never transitively includes rpc-subpath code (`createRpcBalanceReader` et al.), within a documented ceiling | `bundle-consumer.ts`, `bundle-consumer.test.ts`, `fixtures/consumer-root*.ts` |
| #1023 | Dedicated cross-function consistency test: `formatTokenAmount` and the decimals-aware `maxAmount` helper agree on rounding at shared sub-unit boundary values | `max-amount.ts`, `format-maxamount-roundtrip.test.ts` |
| #1024 | `createRpcBalanceReader` reports a no-trustline account as a clean zero balance, distinct from a genuine RPC failure | `balances-rpc-zero-trustline.test.ts` |
| #1025 | Doc page with measured bundle sizes for root / root+balances / root+rpc (and subpath-only savings), plus a CI drift check keeping the numbers honest | `bundle-sizes.md`, `doc-bundle-sizes.test.ts` |

Everything runs under the existing hermetic suite (`npm test` picks up
`contrib/**/*.test.ts`); no network, no build step, no bundler — the bundle
check walks the source import graph instead (see the measurement definition in
`bundle-sizes.md`).

## Notes for maintainers (scope `CONTRIBUTING.md` rule 3 blocks)

Two issue requirements land outside `contrib/` and are prepared here for a
maintainer to apply (or to widen contributor scope and let a follow-up PR
land them):

1. **`createRpcBalanceReader` function comment** (issue #1024) — proposed text
   for `src/balances-rpc.ts`:

   ```ts
   /**
    * Reads a token balance via a read-only RPC simulation of `balance(id)`.
    *
    * No-trustline is zero, not an error: an account with no trustline for the
    * queried asset genuinely holds zero balance, so a successful simulation
    * returning 0 resolves to `0n` and only connectivity/simulation failures
    * throw. Cross-ref: trustline edge cases in contrib/balances-rpc-trustlines.test.ts
    * (issue #269) and the no-trustline contract test in
    * contrib/vellar-sdk-1019-1023-1024-1025/balances-rpc-zero-trustline.test.ts
    * (issue #1024).
    */
   ```

2. **`formatTokenAmount` comment cross-reference** (issue #1023) — append to
   the existing comment in `src/balances.ts`:

   ```ts
   * Inverse of the decimals-aware `maxAmount` helper (see
   * contrib/vellar-sdk-1019-1023-1024-1025/max-amount.ts, batch helper per
   * issue #981). Shared rounding convention: this function is exact and the
   * helper floors toward zero at the sub-unit boundary, so
   * `maxAmount(formatTokenAmount(x, d), d) === x` for every non-negative
   * bigint `x`.
   ```

3. **Cross-link from `website/content/docs/advanced.md`** (issue #1025) — the
   snippet is at the bottom of `bundle-sizes.md`, ready to paste.

## Issue #1023 dependency

The decimals-aware `maxAmount` helper is issue #981 in this batch and is not
in `src/` yet. `max-amount.ts` is a minimal stand-in implementing the contract
the round-trip tests pin (human-readable decimal string or number + asset
decimals → bigint base units; floors toward zero; rejects negatives). When
#981 lands in the SDK, point `format-maxamount-roundtrip.test.ts` at that
helper — the rounding contract asserted here is what must not drift.

## Issue #1019 / #1025 measurement contract

`bundle-consumer.ts` is the single measurement source both the isolation test
(#1019) and the doc drift check (#1025) use. Documented numbers in
`bundle-sizes.md` live between the `bundle-size-measurements` markers and are
asserted equal to the live measurement on every CI run.
