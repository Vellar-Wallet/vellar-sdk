# formatTokenAmount boundaries, balance-reader composability, and rpc export surface

Tests for four issues, kept inside `contrib/` per `CONTRIBUTING.md` rule 3
(external PRs may not touch `src/`).

| Issue | What it covers | File |
| --- | --- | --- |
| #1014 | `formatTokenAmount(0n, …)` returns a well-formed, non-empty `"0"` for every `decimals`, consistent with non-zero formatting | `format-token-amount-boundaries.test.ts` |
| #1015 | A zero-decimals asset (`TokenInfo` with `decimals: 0`) formats whole numbers with no decimal point, and a large amount (i128 max) with no rounding or truncation | `format-token-amount-boundaries.test.ts` |
| #1016 | `createBalanceService` delegates every query to the caller-supplied `BalanceReader`, makes no network calls of its own, and behaves differently when a different reader is swapped in | `balance-service-composability.test.ts` |
| #1017 | `createRpcBalanceReader` is exported from `vellar-sdk/rpc` and is not reachable from the root `vellar-sdk` entry | `rpc-export-surface.test.ts` |

Everything runs in the hermetic suite (`npm test` picks up `contrib/**/*.test.ts`).

## Notes on the real API

- `formatTokenAmount(amount: bigint, decimals: number)` has no separate "asset
  configuration" argument. An asset's config is a `TokenInfo`, and callers pass
  its `decimals`. The #1015 tests build a `TokenInfo` with `decimals: 0` and
  format through `token.decimals`.
- Zero renders as the bare string `"0"` at every `decimals` value. It is not
  padded (`"0.0000000"`) and has no sign, which matches how any whole-number
  amount drops its fractional part.

## Root entry does not load on current `dev` (#1017)

`src/index.ts` re-exports three files that do not exist (`./operator-config`,
`./settlement-failure`, `./facilitator-defaults`), and `src/x402-signer.ts` has
a doc comment with no `/**` opener just after `onSignerAction`. Either one
stops `import("vellar-sdk")` from loading, and the second also fails
`npm run typecheck`.

So `rpc-export-surface.test.ts` checks the root side statically: it walks
every relative import and re-export reachable from `src/index.ts`, then asserts
that `src/balances-rpc.ts` and `src/rpc.ts` are never reached and that no
reached module declares `createRpcBalanceReader`. A runtime case that imports
`vellar-sdk` and inspects its keys is also in the file. It skips while the root
entry fails to load and runs on its own once it loads. Adding
`export * from "./balances-rpc";` to `src/index.ts` fails the static cases.

## Proposed `src/` doc comments (maintainer action)

These issues also ask for doc-comment changes in `src/`, which contributor PRs
may not touch. Proposed text:

1. **`formatTokenAmount` in `src/balances.ts`** (#1014, #1015). Replace the
   existing comment with:

   ```ts
   /**
    * Formats raw token units as a decimal string: no rounding, trailing zeros
    * trimmed ("100000000000", 7 -> "10000"; "10000001", 7 -> "1.0000001").
    *
    * Seven decimals is the Stellar default (XLM and classic-asset SACs).
    * Zero decimals (a whole-unit asset) prints the integer as-is with no
    * decimal point: (42n, 0) -> "42", and very large amounts such as i128 max
    * print every digit, with no rounding or exponent notation.
    *
    * Zero is always the bare string "0", whatever `decimals` is: no padding
    * ("0.0000000"), no sign. Tested in
    * contrib/vellar-sdk-1014-1015-1016-1017/format-token-amount-boundaries.test.ts.
    */
   ```

2. **`createBalanceService` in `src/balances.ts`** (#1016). Add:

   ```ts
   /**
    * Builds a balance service on top of a caller-supplied `BalanceReader`.
    * The service makes no network calls of its own: every balance comes from
    * `reader.getTokenBalance(tokenContractId, holder)`, which must resolve to
    * the raw base-unit balance as a bigint, or reject to signal a failure
    * (`getBalances` rejects; `getBalancesBatch` reports it per item).
    * `createRpcBalanceReader` from "vellar-sdk/rpc" is one implementation; a
    * mock or cached reader works the same way. Tested in
    * contrib/vellar-sdk-1014-1015-1016-1017/balance-service-composability.test.ts.
    */
   ```

3. **`src/index.ts` comment** (#1017). Extend the existing note:

   ```ts
   // (balances-rpc is intentionally NOT re-exported here — import it from
   // "vellar-sdk/rpc" so stellar-sdk stays out of bundles that don't need it.
   // Enforced by contrib/vellar-sdk-1014-1015-1016-1017/rpc-export-surface.test.ts)
   ```

   Keep the phrase `balances-rpc is intentionally NOT re-exported here`, since
   the test asserts it is present. If the test moves under `src/`, update the
   path.
