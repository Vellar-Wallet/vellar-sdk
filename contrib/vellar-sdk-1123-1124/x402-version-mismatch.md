# What happens to x402 if workspace packages resolve different vellar-sdk versions? (#1124)

Proposed content for a new doc page or section (see "Integration into Core"
in this folder's README for where this is intended to land — no `meta.json`
nav file exists under `website/content/docs/` in this repo, so this is
proposed as a section rather than a standalone page).

## The scenario

`packages/cli` and `packages/mcp-x402-payer` each declare their own
`vellar-sdk` dependency range (currently `^0.6.2` and `^0.6.1`
respectively). In an npm workspace, a lockfile that predates a range bump,
an `overrides`/`resolutions` entry, or a package installed outside the
workspace root can make one package resolve a different `vellar-sdk`
version than another — or than the root package.

## What concretely breaks

x402 is a feature introduced at a specific version (documented in
[`x402.md`](./x402.md) as `>= 0.4.0`). If one package in the workspace
resolves to a `vellar-sdk` below that floor while another resolves above
it:

- **The facade is simply absent on the older install.** `wallet.x402` is
  not a feature flag — it is a property that does not exist on the older
  `VellarWallet` type at all. A package built against the pre-0.4.0 install
  fails at the type level (missing property) or throws
  `TypeError: Cannot read properties of undefined (reading 'fetch')` at
  runtime if the access isn't type-checked (e.g. dynamic access from JS).
- **No partial x402 behavior exists.** There is no intermediate state where
  `wallet.x402.fetch` exists but behaves differently — the facade is either
  present (>= 0.4.0, full behavior) or absent (< 0.4.0). The concrete
  failure mode is "my CLI package can't call `wallet.x402.createPayment`
  even though my MCP payer package can," traced to each package's own
  `node_modules/vellar-sdk` resolving independently.
- **Guard behavior (`maxAmount`/`allowedAssets`) cannot silently regress**,
  because there is no partial facade — a workspace package either has the
  full, current guard set or none of it. The risk is a hard failure
  (missing method), not a quietly weaker guard.

## How to detect it

Run `npm ls vellar-sdk` from the workspace root: npm reports every
resolved copy and its version. If `packages/cli` and
`packages/mcp-x402-payer` show different `vellar-sdk` versions (or either
shows a version below the documented x402 floor), workspace resolution has
drifted. The dependency-floor check added alongside this page
(`dependency-floor-check.ts`, #1123) catches the *declared-range* half of
this (a range whose floor permits an incompatible version); it cannot by
itself detect an *already-resolved* mismatch from a stale lockfile — that
needs `npm ls` or an installed-version audit, which is a separate, broader
check proposed in the general workspace version-drift effort this page
cross-links to.

## See also

- [`x402.md`](./x402.md) — the x402 feature set and its `>= 0.4.0`
  requirement.
- The general workspace version-drift documentation proposed elsewhere in
  the issue tracker (not yet landed as of this PR) — this page is the
  x402-specific instance of that broader concern.
