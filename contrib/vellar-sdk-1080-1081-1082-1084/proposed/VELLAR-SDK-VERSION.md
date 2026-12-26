# Which vellar-sdk the MCP payer needs

Minimum `vellar-sdk`: **0.6.3**

This is the payer's own requirement. It is higher than the SDK-level minimum for
x402 features, **0.4.0**, documented in
[`website/content/docs/x402.md`](../../website/content/docs/x402.md). That page
answers "which SDK has `wallet.x402`". This page answers "which SDK can
`vellar-mcp-x402-payer` run against". The payer imports SDK subpaths that
0.4.0 does not have.

## What the payer imports, and which release first ships it

| `vellar-sdk` entry | Used for | First published in |
| --- | --- | --- |
| `vellar-sdk` (root) | `createSessionKeySigner`, `assertAuthEntryInvocation` (smart-account path) | 0.6.0 (`assertAuthEntryInvocation`) |
| `vellar-sdk/x402-guards` | price, asset and network guards; settlement classification; the guard errors | 0.6.0 |
| `vellar-sdk/x402-untrusted` | fencing and sanitising server-supplied text | 0.6.0 |
| `vellar-sdk/log-level` | `VELLAR_LOG_LEVEL` gating of stderr logs | not yet published (after 0.6.2) |

These come from checking each published release's `exports` map and type
declarations (0.4.0, 0.5.0, 0.6.0, 0.6.1, 0.6.2). No published release ships
`vellar-sdk/log-level`, so the minimum is the first release cut from `dev`
after 0.6.2.

## What happens below the minimum

- **0.6.0 to 0.6.2.** The payer does not start. `src/output.ts` imports
  `vellar-sdk/log-level` when the module loads, so Node fails with
  `ERR_PACKAGE_PATH_NOT_EXPORTED` before `main()` runs.
- **Below 0.6.0.** It fails the same way on `vellar-sdk/x402-guards`.

In both cases the payer's startup version check (`version-guard.ts`) never
runs. It only checks the SDK-level 0.4.0 floor anyway, so it cannot catch the
payer's higher requirement. The version has to be right when you install.

## How this stays true

`package.json` declares `"vellar-sdk": "^0.6.3"`, which matches the minimum
above. A test reads this page, the declared range and the payer's real
`vellar-sdk` imports, and fails if any of them disagree.
