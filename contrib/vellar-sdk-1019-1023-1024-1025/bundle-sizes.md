# Bundle-size tracking: root export vs subpath imports

This page records **measured** bundle sizes for minimal `vellar-sdk` consumers
and pins the architectural guarantees behind the subpath exports
(`vellar-sdk/balances`, `vellar-sdk/rpc`). The numbers are produced by the
bundle-size tests in [`contrib/vellar-sdk-1019-1023-1024-1025/`](./) — they are
never hand-measured — and a CI check fails when this page drifts from the
actual measurements (`doc-bundle-sizes.test.ts`, run by `npm test`).

## What is measured

Size = the sum of byte lengths of the first-party `src/` modules in a
consumer's transitive import graph (the consumer's own entry code is
excluded). The walk follows every import/export-from edge and reports external
packages by name rather than measuring them — `@stellar/stellar-sdk` is by far
the dominant external weight and is tracked in the table below. Numbers are
source-graph sizes **before minification**, so they compare consumers against
each other consistently and stay exactly reproducible in CI.

## Guarantees

| Guarantee | Where it is tested |
| --- | --- |
| A consumer of the **root export alone** never transitively pulls in code unique to `vellar-sdk/rpc` — not `createRpcBalanceReader`, not `balances-rpc.ts` / `tx-rpc.ts` (#1019) | `bundle-consumer.test.ts` |
| `vellar-sdk/balances` alone pulls in **no** external packages (in particular no `@stellar/stellar-sdk`) | measured externals below; balances-only bundle test from this batch (#1018) |
| Documented numbers on this page always equal the live measurements (#1025) | `doc-bundle-sizes.test.ts` |
| Root consumer bundle stays under the documented ceiling | `ROOT_EXPORT_BUNDLE_CEILING_BYTES` = 307,200 bytes in `bundle-consumer.ts` (#1019) |

## Measured first-party sizes

| Consumer | First-party bytes | First-party KB | External packages pulled in |
| --- | ---: | ---: | --- |
| root export alone | 241,742 | 236.1 | `@stellar/stellar-sdk`, `@stellar/stellar-sdk/contract`, `zustand/vanilla` |
| root + `vellar-sdk/balances` | 241,742 | 236.1 | same as root alone |
| root + `vellar-sdk/rpc` | 247,487 | 241.7 | same as root alone |
| `vellar-sdk/balances` instead of root | 3,363 | 3.3 | *(none)* |
| `vellar-sdk/rpc` instead of root | 23,968 | 23.4 | `@stellar/stellar-sdk` |

<!-- bundle-size-measurements:start -->
root-export-alone-bytes: 241742
root-plus-balances-bytes: 241742
root-plus-rpc-bytes: 247487
balances-subpath-alone-bytes: 3363
rpc-subpath-alone-bytes: 23968
<!-- bundle-size-measurements:end -->

### Reading the savings

- **Import `vellar-sdk/balances` instead of the root export** when you only
  format token amounts or aggregate balance reads: 3,363 bytes of first-party
  code and **zero external packages**, versus 241,742 bytes plus
  `@stellar/stellar-sdk` for the root export. This is the full
  stellar-sdk-avoidance case.
- **Import `vellar-sdk/rpc` instead of the root export** when you only need
  the RPC-backed balance reader / tx status / reachability helpers: 23,968
  bytes of first-party code instead of 241,742 (you skip the wallet, session,
  and x402 stack) — but you do take on `@stellar/stellar-sdk`, which the rpc
  helpers genuinely need.
- **Root + `vellar-sdk/balances` costs the same as the root export alone**,
  because `src/index.ts` already re-exports `./balances`. The subpath adds no
  weight when the root is already in the graph.
- **Root + `vellar-sdk/rpc` grows the graph by 5,745 bytes** (`rpc.ts`,
  `balances-rpc.ts`, `tx-rpc.ts` — `health.ts`, `balances.ts`, and
  `tx-status.ts` are shared with the root). That delta is exactly the
  rpc-subpath-unique code the root-export guarantee (#1019) keeps out.

### Why the root export still lists stellar-sdk

`@stellar/stellar-sdk` is reachable from the root export through the x402
signer modules and `health.ts` — the root-export guarantee is about **rpc
subpath code**, not about stellar-sdk as such. The subpath that removes
stellar-sdk entirely is `vellar-sdk/balances` (and the pure-decision subpaths
like `vellar-sdk/x402-guards`). Compare the external column above before
choosing an import.

## Measurement caveats

- Sizes cover first-party `src/` modules only; externals are listed by name.
  Minified production bundles add tree-shaking and minification on top, so use
  these numbers for relative comparison and drift detection, not as a promise
  of shipped byte counts.
- The walk records (and this page's numbers exclude) any re-export that points
  at a module missing from the tree. At the time of measurement `src/index.ts`
  re-exports three such modules (`./operator-config`, `./settlement-failure`,
  `./facilitator-defaults`); when they land, the numbers here will move and the
  drift check will fail until this page is updated — that is intentional.

## Proposed cross-link from `website/content/docs/advanced.md`

Contributor PRs may only touch `contrib/` (see `CONTRIBUTING.md`), so the
cross-link itself is left for a maintainer. Suggested addition to the subpath
export section of `website/content/docs/advanced.md`:

```md
### Bundle-size tracking

Measured bundle sizes for the root export and the
`vellar-sdk/balances` / `vellar-sdk/rpc` subpaths — including exactly how much
you save by importing a subpath instead of the root export — are documented in
[Bundle-size tracking](/docs/reference/bundle-sizes).
```

Copy this page to `website/content/docs/reference/bundle-sizes.md` (or the
equivalent docs-registry slot) and register it in
`website/lib/docs-registry.ts` when widening scope past `contrib/`.
