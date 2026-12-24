# Contributing to the Vellar SDK

Thanks for your interest in contributing! Please read these rules before you
start — pull requests that don't follow them will be closed.

## The rules

1. **Fork the repo and work from your fork.** Clone your fork, make your
   changes on a branch there, and push to your fork. Never push to this
   repository directly.

   ```sh
   gh repo fork Vellar-Wallet/vellar-sdk --clone
   cd vellar-sdk
   git checkout dev
   git checkout -b my-change
   # ...work, commit...
   git push -u origin my-change
   ```

2. **All pull requests must target the `dev` branch — never `main`.**
   When you open a PR, set the base branch to `dev`. PRs opened against
   `main` are automatically retargeted to `dev` by a bot (your work is kept,
   you don't need to reopen anything — just set the base to `dev` yourself
   next time). `main` is the release branch and is managed by maintainers
   only.

3. **Contributor changes must stay inside `contrib/`.** External PRs that
   touch any file outside `contrib/` are closed automatically by a bot, even
   if they also target `dev` correctly. See [contrib/README.md](contrib/README.md)
   for what belongs there. If your assigned issue genuinely requires changes
   elsewhere in the codebase, say so on the issue before starting — a
   maintainer will make that change or explicitly widen your scope.

4. **Only work on issues assigned to you.** If you want to pick something up,
   comment on the issue and wait to be assigned before starting. Unsolicited
   PRs for unassigned issues will be closed.

5. **Questions go to the Telegram group.** Don't open issues for questions —
   ask in [our Telegram](https://t.me/+RWPCKXXJTj45Njk0).

## Keeping docs and SDK constants in sync

Some facilitator defaults are documented on the website and mirrored as
constants in the SDK:

- `website/content/docs/operators/configuration.md`
- `website/content/docs/reference/fees.md`

These pages are checked against the shared constants module by
`scripts/check-doc-defaults.mjs`, which runs in CI as a dedicated
`doc-sync` check (separate from the snippet checker). If you change a
documented default on either side, **update the mirrored SDK constant in the
same pull request** — the check fails when the docs and the constants
disagree. Run it locally with:

```sh
node scripts/check-doc-defaults.mjs
```

`website/content/docs/reference/fees.md`'s measured `fee_charged` table and
its suggested `MAX_TX_FEE_STROOPS` table are mirrored as
`MEASURED_MAX_TX_FEE_STROOPS` and `suggestMaxTxFeeStroops()` in
`src/x402-budget-attributes.ts` (see
`website/content/docs/reference/fee-helpers.md` for the full mapping). If you
refresh a measured value in either place, **update both in the same pull
request** — `scripts/check-fee-sync.mjs` (a sibling of `check-doc-defaults.mjs`
above, run in CI as `npm run check:fee-sync`) fails the build when fees.md and
the SDK constants disagree. Run it locally with:

```sh
node scripts/check-fee-sync.mjs
```

`website/content/docs/wallet-methods.md`'s member reference is generated from
the real `VellarWallet` interface and its JSDoc in `src/client.ts`. If you
change that interface or its comments, **rerun the generator and commit the
updated page in the same pull request** — CI fails when the committed page does
not match the freshly generated output:

```sh
node scripts/generate-wallet-methods.mjs          # regenerate the page
node scripts/generate-wallet-methods.mjs --check  # what CI runs
```

## Mainnet example code: never import the bare `MAINNET` constant

`src/config.ts` ships a `MAINNET` constant with `rpcUrl` and `walletWasmHash`
intentionally blank (there's no public SDF mainnet RPC, and passkey-kit's
mainnet wasm hash must be verified per deployment) — spreading or reading from
it directly is the exact mistake `warnIfMainnetSpread()` warns about at
runtime. Any `contrib/` example or `website/content/docs` code snippet must
use `mainnetConfig({ rpcUrl, walletWasmHash })` instead, or, if it only needs
one of the verified fields (e.g. `networkPassphrase`, `usdcIssuer`), reproduce
that value as a local literal with a comment pointing at `src/config.ts` (see
`contrib/examples/mainnet-network-info/mainnet-network-info.ts` for the
pattern) — `src/config.test.ts` already asserts those values, so drift still
fails CI.

`scripts/check-mainnet-usage.mjs` (run in CI as `npm run check:mainnet-usage`)
greps every non-test `contrib/**/*.{ts,mjs}` file and every fenced TS/JS code
block in `website/content/docs/**/*.md` for an import naming the bare
`MAINNET` export, and fails the build when one is found. Run it locally with:

```sh
node scripts/check-mainnet-usage.mjs
```

## Before you open a PR

Make sure the package still typechecks, tests, and builds:

```sh
npm install
npm run typecheck
npm test
npm run build
```

New code is expected to come with tests.

## Testing

The default suite is hermetic — no network, no local stack, no chain:

```sh
npm test
```

### Type-level tests (compile-time)

Structural guarantees on exported domain types (e.g. `CreateWalletInput.username`
being an optional string) are enforced by compile-time tests in `typetests/`,
distinct from the vitest suite. They use `// @ts-expect-error` to assert that an
invalid shape **fails** to compile: if the type definition regresses and the
invalid shape becomes legal, `tsc` reports the directive as unused and the run
fails. They are wired into `npm run typecheck` via `typetests/tsconfig.json`,
so CI catches a type regression like any other:

```sh
npx tsc --noEmit -p typetests/tsconfig.json
```

### Integration harness (client ↔ http-backend)

`src/client-backend-harness.test.ts` wires `client.ts` to a real (loopback) mock
backend server via `http-backend.ts`, exercising wallet initialization, a
balance fetch, and a payment submission over the actual gateway transport
`createHttpWalletBackend` targets. It runs inside `npm test` (the server is
local only). To run just that harness:

```sh
npx vitest run src/client-backend-harness.test.ts
```

### Facilitator error fixtures (canonical source)

`src/x402-test-fixtures.ts` is the **canonical fixture source** for
facilitator-error-mapping tests. It provides a reusable mocked facilitator
response generator (including the four documented spend-control refusal
reasons: `rate_limited_payto`, `rate_limited_url`, `spend_ceiling`, and
`unbound_pool_exhausted`). New tests covering facilitator error conditions
should build on this harness rather than hand-rolling their own mock
responses, so the mapping stays consistent across suites.

### tx-rpc chaos test (network drops mid-poll)

`src/tx-rpc.chaos.test.ts` simulates the RPC network dropping while
`waitForTransaction` is polling for a transaction. A reader stands in for
`createRpcTxStatusReader` and throws exactly as the live RPC does on a drop,
then recovers after a configurable number of failures. The test asserts that
polling resumes and eventually resolves with the correct final status
(`success` / `failed`) rather than wedging or bailing on the first transient
error. Run it in isolation with:

```sh
npx vitest run src/tx-rpc.chaos.test.ts
```

### Load test (concurrent payments submissions)

`src/payments.load.test.ts` is an **optional** load test (not part of `npm
test`) that simulates many concurrent payment submissions through
`payments-client` and measures latency + error rate at increasing concurrency.
Run it locally with:

```sh
npm run test:load
```

It prints a per-concurrency report (p50/p95 latency, error %, and throughput)
and asserts that no submission is lost silently. It is also exposed as an
optional CI job (`load-test`) — trigger it manually via the workflow's "Run
workflow" button; it does not gate normal PRs.

*Observed behavior & bottlenecks.* The SDK's payment path is a fully
asynchronous, shared-nothing promise chain, so a single Node process has no
in-process serialization: with an in-process backend modeled at ~5 ms latency,
error rate stays 0 and throughput scales roughly with concurrency (≈ `(1000 /
latency) × concurrency` submissions/s) up to the transport. The real bottleneck
is therefore the backend/relayer round-trip, not client code — the harness
models this via `BACKEND_LATENCY_MS` and the `failEveryN` error knob. Expect concrete
numbers to vary by machine and by real backend; trust `npm run test:load`'s
report over any fixed figure here.
## Integration testing

Hermetic (`npm test`) never touches the network. A separate, deliberate suite
runs only when you opt in and point it at a **local** stack:

```sh
npm run test:integration
```

It makes real payments on testnet against a locally-running facilitator and
seller (see `packages/mcp-x402-payer/README.md` → "Integration tests" for the
full provisioning recipe). The harness refuses to talk to a hosted facilitator
— the first settlement for a resource URL writes a permanent public catalog
entry — and skips the suite when the environment is unconfigured.

### x402 payment × policy enforcement scenario

`test/integration/layer2.integration.test.ts` and
`test/integration/sdk-x402-policy.integration.test.ts` cover the same
end-to-end claim from two angles: payment authorization checked against a
smart account's on-chain **spending-limit policy**.

- **Within policy** → the payment is authorized and settles on-chain (the
  settlement hash is re-verified against Horizon, never trusted from the
  response).
- **Violating policy** → the payment is **correctly rejected by the chain**.
  `maxAmount` is deliberately set above the over-cap price so no client-side
  guard can be the thing that refuses — only the wallet contract's `__check_auth`
  invoking the policy can.

The MCP variant drives the flow through the payer's `@x402/core` scheme client;
the SDK variant uses the SDK's own `createX402Client` + `createSessionKeySigner`
(with the policy-bearing signer) directly. Both require a provisioning step: a
policy-governed smart account whose session key has a policy contract attached,
plus an under-cap and an over-cap seller.
