# Contributor Sandbox

This folder is the **only place** external contributor PRs may touch.
A PR against the `drips` branch that changes any file outside `contrib/` is closed automatically.

This folder contains reference implementations, standalone wrappers, and validation scripts addressing the assigned issues.

## MCP payer limit rejections, funded simulation source, SDK minimum, and a shared error base (#1080, #1081, #1082, #1084)

[contrib/vellar-sdk-1080-1081-1082-1084/](vellar-sdk-1080-1081-1082-1084/README.md)
adds:

- tests proving `x402_pay` surfaces the SDK's `MaxAmountExceededError`
  distinctly from the payer's `SessionCeilingExceededError`, in both
  directions;
- a startup check that refuses to start on an unfunded or payer-owned
  `simulationSourceAccount`;
- the payer's measured minimum `vellar-sdk` (no published release ships the
  `vellar-sdk/log-level` subpath it imports);
- a `VellarError` base with a stable `code` and a ratchet over every exported
  error class.

Changes outside `contrib/` are verified patches in its `proposed/` folder.
## Runnable examples: agent x402 flow, custom review UI, non-browser sessions, manual wiring (#1096, #1097, #1098, #1099)

[contrib/vellar-sdk-1096-1097-1098-1099/](vellar-sdk-1096-1097-1098-1099/README.md)
adds four examples that run end to end against mocks, each with a test in the
hermetic suite:

- **#1096** [`agent-x402-flow.ts`](vellar-sdk-1096-1097-1098-1099/agent-x402-flow.ts):
  `wallet.agents.mint` with a spending-limit policy grant, then
  `createSessionKeySigner`, then a settled `wallet.x402.fetch`. Covers the
  same flow as the doc page from [#1050](https://github.com/Vellar-Wallet/vellar-sdk/issues/1050).
- **#1097** [`custom-review.ts`](vellar-sdk-1096-1097-1098-1099/custom-review.ts):
  a custom review step on `preparePayment` and `confirm`, covering approve and
  user-cancel. Covers the same scenario as the doc page from [#1132](https://github.com/Vellar-Wallet/vellar-sdk/issues/1132).
- **#1098** [`session-store-adapters.ts`](vellar-sdk-1096-1097-1098-1099/session-store-adapters.ts):
  file-backed and serialized in-memory `createSessionStore` adapters for CLI
  and server processes, with a session surviving a simulated restart. Related
  non-browser adapter test: [#1008](https://github.com/Vellar-Wallet/vellar-sdk/issues/1008).
- **#1099** [`manual-wiring.ts`](vellar-sdk-1096-1097-1098-1099/manual-wiring.ts):
  `createPasskeyKitConnector`, `createPaymentClient` and `createSessionStore`
  wired by hand in place of `createVellarWallet`. Covers the same wiring as the
  doc page from [#1012](https://github.com/Vellar-Wallet/vellar-sdk/issues/1012).

Also includes `proposed/x402-catalog-guard.patch`, which fixes a dev bug that
makes every `wallet.x402.fetch` throw `CatalogEntryUnverifiableError`.
## Typed-error docs check, generator, pinned codes, and MCP payer startup diagnostic (#1083, #1085, #1086, #1087)

[contrib/vellar-sdk-1083-1085-1086-1087/](vellar-sdk-1083-1085-1086-1087/README.md)
adds a check that every exported `src` error class is documented in
`error-codes.md`, a generator for the page's stable-codes table that reads each
class's `code` from the shared base type, a test pinning the codes of the four most
important x402 errors by name, and a test that the MCP payer reports an
`X402NotConfiguredError` at startup as one redacted stderr line. Changes needed
outside `contrib/` are prepared as verified patches in its `proposed/` folder.
## Ledger-window reset timing, friendbot command, and MCP payer session vs on-chain window (#1072, #1073, #1078, #1079)

[contrib/vellar-sdk-1072-1073-1078-1079/](vellar-sdk-1072-1073-1078-1079/README.md)
adds a `vellar ledger-window` command that reports time until the next tumbling
reset alongside the remaining budget, a testnet-only `vellar friendbot` command
with rate-limit handling, a test that the MCP payer surfaces an on-chain
tumbling-window rejection its own ledger would have allowed, and a doc page on
how the session ceiling relates to the on-chain cap. Changes needed outside
`contrib/` are prepared as verified patches in its `proposed/` folder.
## Demo-seller end-to-end test, suitability doc, network safety guard, and CHANGELOG version audit (#1114, #1115, #1116, #1122)

[contrib/vellar-sdk-1114-1115-1116-1122/](vellar-sdk-1114-1115-1116-1122/README.md)
adds an opt-in integration test exercising the full documented demo-seller
flow with independent Horizon settlement verification, a doc page on the
demo seller's suitability and CI-usage limits, a network guard ensuring that
test never targets pubnet/mainnet, and an audit confirming CHANGELOG.md has
no 0.4.0 entry to trace x402.md's minimum-version claim to.

---

## advanced.md error contract, fixture coverage, and the x402 error index (#1091, #1093, #1094, #1095)

[contrib/vellar-sdk-1091-1093-1094-1095/](vellar-sdk-1091-1093-1094-1095/README.md)
adds a contract test that runs every advanced.md building-block error through
the real connector, payment-client, session-store and facade code paths. It
adds an error-scenario fixture module, plus a check that the module covers every
error condition documented in x402.md, advanced.md and buyers/spend-controls.md.
It also adds an index page for the 24 x402 and agent-key error classes, each with
its enforcement layer, and a CI drift check so a new class in that family cannot
ship without an entry. Changes needed outside `contrib/` are verified patches in
its `proposed/` folder.

---

## Agent-key multi-budget isolation, mid-session rotation, shed temporary keys, and CLI `--max-amount` (#1052, #1055, #1057, #1060)

[contrib/vellar-sdk-1052-1055-1057-1060/](vellar-sdk-1052-1055-1057-1060/README.md)
adds tests proving two agent keys with distinct spending-limit grants enforce
independent budgets on a shared `wallet.x402` config (#1052), a distinct
`TemporaryAgentKeyShedError` and tests for a temporary-store agent key shed at
its storage TTL (#1055), tests proving mid-session key revocation fails an
in-flight `wallet.x402.fetch` cleanly without corrupting session store or spend
ledger state (#1057), and a `--max-amount` flag for `vellar pay` using the
decimals-aware `maxAmount` helper and SDK `MaxAmountExceededError` semantics
(#1060), plus proposed docs for `error-codes.md` and `packages/cli/README.md`.

---

## formatTokenAmount boundaries, balance-reader composability, and rpc export surface (#1014, #1015, #1016, #1017)

[contrib/vellar-sdk-1014-1015-1016-1017/](vellar-sdk-1014-1015-1016-1017/README.md)
adds boundary tests for `formatTokenAmount` at exactly zero and for
zero-decimals assets, tests showing `createBalanceService` delegates to any
caller-supplied `BalanceReader`, and an export-surface test pinning
`createRpcBalanceReader` to the `vellar-sdk/rpc` subpath and off the root entry.

## Balances subpath bundle guarantee, rpcUrl validation, multi-asset batching, and decision guide (#1018, #1020, #1021, #1022)

[contrib/vellar-sdk-1018-1020-1021-1022/](vellar-sdk-1018-1020-1021-1022/README.md)
adds an esbuild-based check that `vellar-sdk/balances` alone never bundles
`@stellar/stellar-sdk` and stays under a size ceiling, a named `InvalidRpcUrlError`
for a malformed `createRpcBalanceReader` `rpcUrl`, direct multi-asset tests for
`createBalanceService().getBalancesBatch`, and a balances-versus-rpc decision guide
checked against the real exports. Changes needed outside `contrib/` are prepared as
verified patches in its `proposed/` folder.

---

## Root-export bundle isolation, rounding consistency, and bundle-size docs (#1019, #1023, #1024, #1025)

[contrib/vellar-sdk-1019-1023-1024-1025/](vellar-sdk-1019-1023-1024-1025/README.md)
adds a source-graph bundle-size test asserting the root export never pulls in
rpc-subpath code, a cross-function rounding consistency test between
`formatTokenAmount` and the decimals-aware `maxAmount` helper, a
no-trustline-is-zero-not-an-error contract test for `createRpcBalanceReader`,
and a measured bundle-size doc page kept in sync with the tests by a CI drift
check.

---

## Catalog trust and x402 shape tooling (#873, #874, #875, #877)

[contrib/vellar-sdk-873-874-875-877/](vellar-sdk-873-874-875-877/README.md)
adds a client-side catalog durability probe with an inconclusive verdict, a
restart-aware discovery wrapper that never assumes durability, a minimal x402
seller paired with the SDK buyer flow, and an optional pre-submission x402 shape
self-check based on the explorer's four structural conditions.

---

## SDK consumer tooling for local facilitators (#867, #869, #870, #871)

[contrib/vellar-sdk-867-869-870-871/](vellar-sdk-867-869-870-871/README.md)
adds a pre-payment budget gate, an opt-in quote-and-pay integration test with a
clean-skip preflight, a fresh 50-key `CHANNEL_ACCOUNT_SECRET_KEYS` generator,
and an SDK-consumer focused local facilitator setup page. The budget gate reads
the real measured fee constants because the upstream fee-bid helper currently
has broken imports.

---

## NetworkConfig migration, history, and consistency (#853, #854, #855, #856)

[contrib/network-config-853-856/](network-config-853-856/README.md) adds
`migrateNetworkConfig`, a native-SAC consistency check, a USDC simulation
error that is distinct from a network failure, and a field-history page
checked against `src/config.ts`.



---

## MCP Payer Health-Check Script, Bundle-Size Budget, x402 Latency Benchmark, and API Surface Diff (#679, #684, #685, #686)

Four independent reference implementations, each documented in its own
subfolder.

- **[contrib/mcp-payer-healthcheck/](mcp-payer-healthcheck/README.md)** (#679):
  a standalone health-check script that spawns the MCP payer process,
  sends one JSON-RPC `tools/list` request over its stdio transport, and
  exits with a distinct code for healthy / unresponsive / not-running.
- **[contrib/bundle-size-budget/](bundle-size-budget/README.md)** (#684):
  a size-check step measuring `dist/` output for the root package,
  `packages/cli`, and `packages/mcp-x402-payer` against a configurable
  budget per package, with an `--update-budgets` helper for a deliberate,
  reviewed size increase.
- **[contrib/x402-latency-benchmark/](x402-latency-benchmark/README.md)** (#685):
  a repeatable benchmark measuring quote, sign, and submit phase latency
  of the x402 payment flow against a local fixture, recording results to
  a committed, append-only NDJSON file.
- **[contrib/api-surface-diff/](api-surface-diff/README.md)** (#686): a
  script diffing the public export surface of the previously published npm
  version against the current working tree's build output, flagging any
  removed or changed export before publish.

Each subfolder's README has the full "What It Does" / verification /
"Integration into Core" writeup.

---

## Recipe: CI Job to Build and Typecheck Every Contrib Example (#631)

A complete implementation recipe and reference for building a CI job that validates every example in `contrib/` and `contrib/examples/`.

**Files**:
- **[check-contrib-examples-recipe.md](check-contrib-examples-recipe.md)**: Detailed design document with requirements, implementation strategy, and integration checklist
- **[check-contrib-examples-reference.mjs](check-contrib-examples-reference.mjs)**: Reference implementation showing the intended pattern

**What it does**: Ensures every example subdirectory with a `package.json` or `tsconfig.json` builds and typechecks, catching drift early when the SDK evolves.

**Integration path**: Copy the reference implementation to `scripts/check-contrib-examples.mjs`, add unit tests, wire into `.github/workflows/ci.yml`, and update documentation.

---

## 1. Fallback Path for x402-client Discovery Timeout (#279)

We implement `createX402ClientWithFallback` inside [contrib/x402-client-fallback.ts](file:///c:/Users/DELL/drips/luchi/vellar-sdk/contrib/x402-client-fallback.ts). 

### Behavior
- **`timeoutMs`**: Wraps the initial discovery request (`doFetch` call) in an `AbortController` timeout.
- **`fallbackResponse`**: If the request times out (aborted), it intercepts the failure and returns the configured fallback response (or a default 504 Gateway Timeout JSON response) with `isFallback: true` and `paid: false`.
- **Typings**: Leverages `X402FetchInitWithFallback` and `X402ResponseWithFallback`.

### Integration into Core
To integrate this into the main codebase:
1. Merge the properties `timeoutMs` and `fallbackResponse` into `X402FetchInit` inside `src/x402-types.ts`.
2. Merge `isFallback` into `X402Response` inside `src/x402-types.ts`.
3. Wrap the initial `doFetch` inside `x402Fetch` in `src/x402-client.ts` using the same `AbortController`/`setTimeout` logic.

---

## 2. Pre-release Smoke Test Script (#288)

We implement the smoke test script inside [contrib/smoke-test.mjs](file:///c:/Users/DELL/drips/luchi/vellar-sdk/contrib/smoke-test.mjs).

### Manual Run
Verify that the package core exports compile, load, and run correctly after building the package:
```sh
npm run build
node contrib/smoke-test.mjs
```

### Integration into Core
To run this automatically during releases, wire it in the root `package.json`'s `prepublishOnly` lifecycle hook:
```json
"prepublishOnly": "npm run typecheck && npm test && npm run build && node contrib/smoke-test.mjs"
```

---

## 3. Automated Changeset Validation in Release CI (#285)

We implement the validation script inside [contrib/validate-changeset.mjs](file:///c:/Users/DELL/drips/luchi/vellar-sdk/contrib/validate-changeset.mjs) and its unit tests inside [contrib/validate-changeset.test.ts](file:///c:/Users/DELL/drips/luchi/vellar-sdk/contrib/validate-changeset.test.ts).

### Manual Run
Run the validation script against simulated repository state:
```sh
node contrib/validate-changeset.mjs
```

### CI Check Integration
To enforce changeset entries for pull requests that touch source files (in `src/` or `packages/`), add a workflow step in `.github/workflows/ci.yml` (and check out with full history using `fetch-depth: 0`):
```yaml
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - name: Validate Changeset
        if: github.event_name == 'pull_request'
        env:
          GITHUB_BASE_REF: ${{ github.base_ref }}
          PR_LABELS: ${{ join(github.event.pull_request.labels.*.name, ',') }}
        run: node contrib/validate-changeset.mjs
```

---

## 4. Stellar RPC Retry Outage Fixes (#277)

We implement a resilient wrapper for Stellar RPC servers inside [contrib/rpc-server.ts](file:///c:/Users/DELL/drips/luchi/vellar-sdk/contrib/rpc-server.ts).

### Retry Policy
- **Exponential Backoff with Jitter**: Retries failed calls up to 3 times (4 attempts total) with exponential delay ($100\text{ms}$ base, $1000\text{ms}$ max) and full random jitter to prevent retry storms.
- **Circuit Breaker**: Keys circuit breakers globally per RPC endpoint. If an endpoint fails 5 consecutive times, the breaker shifts to `OPEN` for a 10-second cooldown period, immediately fast-failing subsequent requests with `RpcCircuitBreakerError` to protect backend nodes.

### Integration into Core
To integrate this into the core SDK:
1. Re-export the wrapped `Server` class and `RpcCircuitBreakerError` from `src/rpc.ts`.
2. Swap the instantiation of `new rpc.Server(...)` for `new Server(...)` inside `src/balances-rpc.ts` and `src/tx-rpc.ts`.

---

## 5. Data Retention Guidance for Cached Session State (#292)

We implement the retention window inside [contrib/session-retention.ts](contrib/session-retention.ts),
with the full guidance in [contrib/session-retention.md](contrib/session-retention.md) and tests in
[contrib/session-retention.test.ts](contrib/session-retention.test.ts).

### Recommended Window
- **30 days of inactivity** (`DEFAULT_SESSION_MAX_AGE_MS`). Cached session state is not a credential
  (no key material; every signature still needs a live WebAuthn ceremony), but it is a durable link
  between a browser profile and an on-chain account, so it should not persist indefinitely.
- **Idle, not absolute**: age is measured from `lastActiveAt`, which `touch()` refreshes, so an
  active session renews while an abandoned one ages out.
- Shorten it for stricter deployments — a few hours for shared kiosks or custodial dashboards.
  See the deployment table in the guidance doc.

### Enforcement on Read
- **`withSessionRetention(adapter, { maxAgeMs })`** wraps any `SessionStorageAdapter`. On `load()`,
  state older than `maxAgeMs` yields `null` **and is cleared from the underlying storage** — expired
  state is evicted, not merely ignored.
- Wrapping the adapter rather than the store applies the window to every read path and composes with
  any adapter without the core store knowing retention exists.
- **`isSessionExpired(session, maxAgeMs?, now?)`** exposes the same rule as a pure helper.
- Unparseable `lastActiveAt` counts as expired; a future one (clock skew) never does; a failed
  eviction still reports expiry; a non-positive or `NaN` `maxAgeMs` throws a `RangeError` at wiring.

### Integration into Core
See [contrib/session-retention.md](contrib/session-retention.md) for the step-by-step recipe and the
proposed `README.md` section. In short:
1. Move `DEFAULT_SESSION_MAX_AGE_MS` and `isSessionExpired` into `src/session.ts`; export both from `src/index.ts`.
2. Add `maxAgeMs?: number` to `CreateSessionStoreOptions` and enforce it in `restore()`.
3. Add the proposed "Session retention" section to the root `README.md`.

> Note: `src/session.test.ts` does not currently parse on `dev` (an unterminated `it(` block in the
> teardown suite), which must be fixed before these tests can be ported there.

---


## 6. A Clearer Failure Mode for Policy-Governed Signers (#387)

We implement the diagnostics for the policy-governed failure mode inside
[contrib/policy-governed-signer-failure-mode.ts](contrib/policy-governed-signer-failure-mode.ts),
with unit tests in [contrib/policy-governed-signer-failure-mode.test.ts](contrib/policy-governed-signer-failure-mode.test.ts)
and an end-to-end proof in [contrib/policy-governed-signer-failure-mode.e2e.test.ts](contrib/policy-governed-signer-failure-mode.e2e.test.ts).

### Behavior

- **The failure**: a policy-governed key configured WITHOUT its `policies` signs an
  incomplete signature map, which the wallet rejects outright with `Error(Contract, #110)` —
  the wallet's GENERIC auth-failure wrapper. It reads as a broken signer, and #110 also covers
  policy refusals (over budget), so the code alone cannot say which fix applies. Verified on
  testnet: an ed25519-only map against a policy-governed wallet fails with #110; the same
  payment carrying the policy entries reaches the policy and is judged on its merits.
- **`looksLikeMissingPolicyCosigner(detail)`**: true only when #110 is present AND the
  diagnostics show no policy was ever invoked (`policy__` call absent). A policy refusal
  produces the same #110 with a nested `policy__` diagnostic and must NOT reclassify.
- **`missingPolicyCosignerError(detail)`**: the typed `MissingPolicyCosignerError` naming the
  fix (pass every policy in the key's `SignerLimits` as `policies`), the greppable hint
  constant, the alternative cause (a policy refusing an over-budget payment), and the raw
  diagnostics. Nothing was signed or settled by this rejection path.
- **`warnIfPolicyGovernedWithoutPolicies(kind, policies, policyGoverned)`**: warns (never
  refuses) when a key DECLARED `policyGoverned` carries no policies — the one combination
  that cannot work on chain, caught at construction before any RPC round-trip.
- **`withMissingPolicyCosignerClassification(doFetch)`**: a catch-side wrapper that turns the
  core client's generic `PaymentRejectedError` into the typed error for the missing-co-signer
  shape only. This is the standalone integration path — use it around `wallet.x402.fetch(...)`
  until core adopts the classification.

The E2E test drives the REAL client on unmodified `dev` (real signing, real 402 loop, real
XDR parsing; only the RPC transport and facilitator fetch are stubbed) and asserts the typed
error reaches the caller with a genuinely signed envelope in the `PAYMENT-SIGNATURE` header.

### Manual Run

```sh
npx vitest run contrib/policy-governed-signer-failure-mode.test.ts contrib/policy-governed-signer-failure-mode.e2e.test.ts
```

### Integration into Core

A complete implementation of this recipe already exists as commit `a34a4d4` (PR #421, closed
for touching files outside `contrib/`) on branch `feat/policy-governed-signer-failure-mode` —
maintainers can cherry-pick from it directly. In summary:

1. **`src/x402-types.ts`** — add the `MissingPolicyCosignerError` class (same shape as the one
   in the contrib module) alongside the other x402 error classes.
2. **`src/x402-signer.ts`** — move `MISSING_POLICY_COSIGNER_HINT`,
   `looksLikeMissingPolicyCosigner` and `missingPolicyCosignerError` from the contrib module
   (importing the error from `./x402-types`); add `policyGoverned?: boolean` to
   `SessionKeySignerConfig` and `PasskeyX402SignerConfig`; call
   `warnIfPolicyGovernedWithoutPolicies("createSessionKeySigner", policies, config.policyGoverned)`
   at the top of both factories (after policy validation, before returning the signer).
3. **`src/x402-client.ts`** — replace the generic rejection throw on the paid retry
   (`throw new PaymentRejectedError(\`x402 payment was not accepted…\`, reason)`) with the
   classifying version: build the `detail` string, and throw `missingPolicyCosignerError(detail)`
   when `looksLikeMissingPolicyCosigner(detail)`, else the existing `PaymentRejectedError`.
   Until this lands, consumers can wrap fetches with `withMissingPolicyCosignerClassification`
   — no core change needed.
4. **Docs** — add `MissingPolicyCosignerError` to the error-codes reference table and a short
   `policyGoverned` note to the x402 docs page.

> Prerequisite: `dev`'s `src/` currently has merge corruption that blocks the full suite
> (see the closed PR's repair commit): `src/session.test.ts` is missing the closing braces
> of the teardown suite before the "refresh & expiry edge cases" describe; `src/tx-rpc.ts`
> calls the nonexistent `Transaction.fromXDR` (should be `TransactionBuilder.fromXDR(xdr,
> networkPassphrase)`); `src/balances.ts` types `getBalancesBatch` tokens as full `TokenInfo[]`
> (the implementation only reads `contractId` — `Pick<TokenInfo, "contractId">[]`); and
> `src/x402-signer.ts` has a broken JSDoc comment (the capabilities block is missing its
> `/**` opener, so the file does not PARSE — `npm run typecheck` fails on `dev`) plus
> unreachable duplicate signing code after the `try/catch` in `createSessionKeySigner`
> (harmless at runtime; both removed when integrating). The contrib tests
> here do NOT depend on those repairs — they pass on unmodified `dev`, and import from
> `../src/x402-client.js` / `../src/x402-types.js` directly to avoid the one module that
> does not parse.

---

## 7. Direct Unit Tests for the Payments Client Relayer Constraints

We add [contrib/payments-client-relayer-constraints.test.ts](payments-client-relayer-constraints.test.ts),
testing `src/payments-client.ts` directly rather than only indirectly through
`payments.test.ts` / `payments.load.test.ts`.

### Coverage
- **Relayer timeout on every transfer path**: asserts `transfer()` is always called with
  `{ timeoutInSeconds: RELAYER_MAX_TIMEOUT_SECONDS }` across several from/to/amount
  combinations, plus a guard that the constant stays under the relayer's hard 60s ceiling
  (error 7002) — if a refactor ever drops the explicit option, sac-sdk's 300s default would
  return and this suite catches it at the source instead of at a confusing relayer rejection.
- **`InvalidRecipientError` boundaries**: invalid address, recipient equal to sender, and that
  the SAC client is never reached once the recipient is rejected.
- **`InvalidAmountError` boundaries**: zero and negative amounts, and that the SAC client is
  never reached once the amount is rejected.
- **`confirm()` submission gate**: `preparePayment()` alone never calls `kit.sign` or
  `backend.submitTransaction` — only calling the returned `confirm()` does, proving a payment
  cannot be submitted without the caller explicitly acting on the reviewed `PaymentReview`.

### Integration into Core
No source changes are proposed — this is additive test coverage for existing behavior in
`src/payments-client.ts`. A maintainer may choose to move this file to
`src/payments-client.test.ts` verbatim.

---

## 8. Direct Unit Tests for the HTTP Wallet Backend

We add [contrib/http-backend-tests.test.ts](http-backend-tests.test.ts), testing
`src/http-backend.ts` directly. It was previously covered only indirectly via
`client-backend-harness.test.ts`.

### Coverage
- **Every `toApiError` branch**: a JSON error body with `message`, a JSON body with only
  `error`, a non-JSON body (the `catch` fallthrough), and the fallback `Wallet API request
  failed (<status>)` message when the body has neither field.
- **`WalletApiError.status` and `.code`**: asserted directly off the thrown instance, including
  the case where `.code` is `undefined` because the body carried no `error` field.
- **All three documented endpoints** (`/wallet/create`, `/wallet/connect`, `/wallet/submit`)
  post the exact request shape, and `/wallet/connect`'s 404-as-`undefined` special case is
  covered separately from its generic error path.

### Integration into Core
No source changes are proposed — this is additive test coverage for existing behavior in
`src/http-backend.ts`. A maintainer may choose to move this file to `src/http-backend.test.ts`
verbatim.

---

## 9. License Decision: AGPL-3.0 Transitive Dependency

We record the finding in [contrib/license-decision.md](license-decision.md): the production
tree carries exactly one copyleft package, `@openzeppelin/relayer-sdk@1.10.0`
(AGPL-3.0-or-later), reached only via `passkey-kit@0.16.5 -> @openzeppelin/relayer-plugin-channels@0.20.0`.

### Verified
- The chain and its license, directly against `package-lock.json`.
- `passkey-kit` is a `devDependency` and an *optional* `peerDependency` — the AGPL branch
  carries `"dev": true` in the lockfile, so it is absent from a production install unless a
  consumer opts into `passkey-kit` themselves.
- No `package.json` in this repo lists it, and nothing under `src/`, `packages/cli/src`, or
  `packages/mcp-x402-payer/src` imports from `passkey-kit`.

### Decision
No action required on vellar-sdk's own licensing: the AGPL package is unreachable from
anything vellar-sdk ships and is never bundled into `dist/`. Full reasoning and the conditions
that would require revisiting this are in the doc.

### Integration into Core
Move [contrib/license-decision.md](license-decision.md) to `reference/license.md` (the
directory does not exist on `dev` yet).

---

## 10. Warn Loudly Before Any Mainnet Payment

We implement `confirmMainnetPayment` and `formatMainnetWarning` inside
[contrib/mainnet-payment-warning.ts](mainnet-payment-warning.ts), with tests in
[contrib/mainnet-payment-warning.test.ts](mainnet-payment-warning.test.ts).

### Behavior
- **No-op off mainnet.** Any network other than `"mainnet"` returns immediately — no banner,
  no prompt.
- **`formatMainnetWarning`**: an unmistakable notice showing network, asset, and amount,
  printed before anything is signed.
- **`confirmMainnetPayment`**: on mainnet, always prints the warning first (even with
  `assumeYes: true`, so a scripted run's logs still show what was spent), then either skips
  the prompt (`assumeYes`), refuses outright when input is non-interactive and `assumeYes` is
  not set (fails closed instead of hanging on an unanswerable prompt), or prompts and requires
  the literal answer `"YES"`. A refusal throws `RealFundsConfirmationDeclinedError` — nothing
  is signed.
- **`withNetwork`**: a pure helper to merge `network` onto any MCP payer result, so it appears
  at the top level even on responses without a `settlement` (e.g. "no payment required").

### Integration into Core
1. **CLI** (`packages/cli/src/commands/pay.ts`): add a `--yes` boolean option to `makePayCommand`
   (default `false`). Between step 2 (ceiling/sponsorship checks, ~line 202) and step 3
   (build-and-sign, ~line 204), call:
   ```ts
   await confirmMainnetPayment({
     network: opts.network,
     asset: chosen.asset ?? "?",
     amount: price.toString(),
     assumeYes: opts.yes,
   });
   ```
   wrapped in the existing top-level `try`, so `RealFundsConfirmationDeclinedError` is reported
   through the same `catch (err)` → `console.error` → `process.exit(1)` path already there.
2. **MCP payer startup** (`packages/mcp-x402-payer/src/bin.ts`): already logs `network:
   config.network` in the `"vellar x402 payer ready"` log line (lines 30-38) — no change
   needed there.
3. **MCP payer results** (`packages/mcp-x402-payer/src/payer.ts`): wrap each `QuoteResult` and
   `PayResult` return value in `withNetwork(result, config.network)` — currently `network` only
   appears inside `settlement`, which is absent on the "no payment required" / unpayable
   branches (e.g. the early return at `payer.ts:229`, the refusal branch around `payer.ts:263-268`,
    and the no-challenge return around `payer.ts:284-289`).

---

## 11. Fuzz Tests for Auth-Entry Validation (#442)

We add [contrib/auth-entry-fuzz/auth-entry-fuzz.test.ts](auth-entry-fuzz/auth-entry-fuzz.test.ts),
extending the coverage in `src/x402-auth-entry.test.ts` with structurally hostile XDR inputs.

### Coverage
- **Wrong ScVal types in each arg position**: string, u32, bool, map, and vec where an address
  or i128 is expected. Every case asserts the typed `AuthEntryMismatchError` and the specific
  `field` — never merely that something threw.
- **Deeply nested sub-invocations**: depth 1, 3, 10, and multiple siblings. The existing test
  covers one level; these exercise the length comparison against arbitrarily deep nesting.
- **i128 boundary amounts**: maximum (`2^127 - 1`), minimum (`-2^127`), negative, and zero.
  Both the refusal case (expected ≠ actual) and the acceptance case (expected = actual) at
  the boundaries.
- **Truncated and structurally invalid XDR**: empty buffer, single byte, random bytes,
  truncated valid entry, and raw non-XDR text. Every case asserts the function never returns
  normally on input it could not fully parse.

### Integration into Core
No source changes — these are additive fuzz tests for existing validation in
`src/x402-auth-entry.ts`. A maintainer may move this file to `src/x402-auth-entry.fuzz.test.ts`.

---

## 12. Load Test for the x402 Payment Path (#443)

We add [contrib/x402-load-test/x402-payment.load.test.ts](x402-load-test/x402-payment.load.test.ts),
following the structure and naming of `src/payments.load.test.ts`.

### What It Tests
- **Guard layer throughput at increasing concurrency**: the pure `selectRequirements` and
  `parseAmount` functions plus `assertAuthEntryInvocation`, driven at concurrency levels
  [1, 5, 10, 25, 50, 100] with 200 iterations per level. Reports p50/p95 latency and throughput.
- **Identical decisions under concurrency**: 50 workers × 100 iterations, asserting every
  guard decision is structurally identical. Any divergence indicates shared mutable state.
- **No unbounded memory growth**: 5,000 iterations of the full guard + validation pipeline,
  asserting heap growth stays under 10 MB. This is the failure an agent looping for hours
  would hit.

### Integration into Core
Wire this file into the existing load-test CI job in `.github/workflows/ci.yml` by adding
it to the `vitest.run` command alongside `src/payments.load.test.ts`. It is excluded from
`npm test` by the `*.load.test.ts` glob in `vitest.config.ts`.

---

## 13. Type-Level Verification of the Passkey-Kit Range (#444)

We add [contrib/passkey-kit-range/passkey-kit-range-check.test.ts](passkey-kit-range/passkey-kit-range-check.test.ts),
verifying that the `PasskeyKitLike` structural seam matches the real `PasskeyKit` class.

### What It Checks
- **`PasskeyKit extends PasskeyKitLike`**: the critical assignability check. If passkey-kit
  adds a required parameter to `createWallet`/`connectWallet`, or changes the return shape,
  this file fails at compile time.
- **Return type shape**: destructured fields `keyIdBase64`, `contractId`, and `signedTx` from
  `createWallet`, and `keyIdBase64` + `contractId` from `connectWallet`, verified against the
  actual return types.
- **`wallet` property**: must exist and be optional (the connector checks `kit.wallet` to
  decide whether to reconnect).
- **`connectWallet` keyId type**: must accept `string` (the connector passes `string` from
  `resumeKitConnection`).

### Limitations
This verifies against the installed devDependency (`^0.16.5`, the upper end of the declared
range `>=0.13.0 <0.17.0`). The lower end (0.13.0) would require installing that version in a
separate CI step — if the seam breaks there, the correct fix may be narrowing the declared
range rather than widening the seam.

### Integration into Core
No source changes. Runs as part of `npm test` (hermetic, type-level only). If the seam needs
narrowing, update the `peerDependencies` range in `package.json`.

---

## 14. Idempotency Key for Wallet Backend Submission (#446)

We implement [contrib/idempotency-key/idempotency-key.ts](idempotency-key/idempotency-key.ts)
with tests in [contrib/idempotency-key/idempotency-key.test.ts](idempotency-key/idempotency-key.test.ts).

### What It Does
- **Generates a UUID idempotency key per logical submission** (not per attempt). The same key
  is reused across retries of the same submission so the backend can deduplicate.
- **Distinguishes definite from ambiguous failures**: DNS resolution failure and connection
  refused mean the backend never saw the request (safe to retry with a fresh key via
  `DefiniteNetworkError`). Timeouts and connection resets are ambiguous — the request may
  have been received (surfaced as `AmbiguousSubmissionError` with the key attached).
- **Retries up to 3 times** on ambiguous failures with exponential backoff (100ms, 200ms,
  400ms).
- **Documents the server contract**: the backend must read `Idempotency-Key` from the request
  header and return the original response on a repeat key.

### Server Contract
```
POST /wallet/create
Header: Idempotency-Key: <uuid>
Body:   { keyId, contractId, network, signedTx }

Same key → original 200 (deduplicated).
Same key, in-flight → 409 Conflict.
Same key, original failed → allow retry.
Keys expire after 24 hours.
```

### Integration into Core
1. **`src/http-backend.ts`**: Accept an optional `Idempotency-Key` header on POST `/wallet/create`.
2. **`src/passkeykit-connector.ts`**: Wrap `backend.submitWalletCreation` with
   `withIdempotencyKey(backend)` so retries reuse the same key.
3. **`README.md`**: Document the `Idempotency-Key` header and server obligations.

---

## 15. Body-Hash Binding for the Facilitator Request Signer (#459)

We implement `computeBodyBinding` and `canonicalRequestStringWithBodyHash` inside
[contrib/x402-request-auth-body-hash.ts](x402-request-auth-body-hash.ts), with tests in
[contrib/x402-request-auth-body-hash.test.ts](x402-request-auth-body-hash.test.ts).

### What It Does
- **Binds the body by a SHA-256 content hash** rather than by raw inclusion, so the canonical
  string is fixed-length and a streaming body can be handled without buffering the whole thing
  into the signature input.
- **Distinguishes absent from empty**: an absent body (`undefined`/`null`) produces `"absent:"`,
  while an empty string produces `"empty:<sha256-of-empty>"`. They must not collide.
- **Hash**: SHA-256 via the Web Crypto API (browser-safe, no `node:crypto`).
- **Encoding**: lowercase hex (64 characters).
- **Conformance vectors**: exact inputs and expected outputs so an independent verifier cannot
  disagree on the hash or encoding.

### Why Body-by-Value Is a Problem
The current `canonicalRequestString` in `src/x402-request-auth.ts` (line 114-128) includes the
body as the 5th newline-joined field. Two bodies that are semantically equivalent but byte-different
(e.g. different JSON key order) produce different signatures, and any difference in serialisation
silently breaks verification. The body-hash binding fixes this by hashing the raw bytes.

### Integration into Core
1. **`src/x402-request-auth.ts`**: Replace `canonicalRequestString` with a version that calls
   `computeBodyBinding` for the body field. The function becomes `async`.
2. **`signFacilitatorRequest`** and **`verifyFacilitatorRequest`**: update to use the new async
   canonical string function.
3. **`src/x402-request-auth.test.ts`**: add the conformance vectors from this module.

---

## 16. Structured Error Codes Across the SDK Surface (#460)

We implement the error code registry inside [contrib/structured-error-codes.ts](structured-error-codes.ts),
with tests in [contrib/structured-error-codes.test.ts](structured-error-codes.test.ts).

### What It Does
- **Adds a stable string code to every exported error class**. Codes are SCREAMING_SNAKE_CASE
  with a category prefix (e.g. `PAYMENT_MAX_AMOUNT_EXCEEDED`, `WALLET_API_ERROR`).
- **Codes are stable across releases** — consumers will branch on them. Adding a new code is
  safe; renaming or removing one is a breaking change.
- **Cross-checks against `website/content/docs/reference/error-codes.md`**: identifies facilitator-only
  codes (string codes in JSON body, not SDK classes) and any SDK errors missing from the docs.
- **`getErrorCode(error)`**: the primary way consumers should read error codes.

### Integration into Core
1. **Each error class** in `src/`: add a `code` property set to the corresponding value from
   `ERROR_CODES`. Example:
   ```ts
   export class MaxAmountExceededError extends Error {
     readonly code = "PAYMENT_MAX_AMOUNT_EXCEEDED" as const;
     // ...
   }
   ```
2. **`src/index.ts`**: export `ERROR_CODES`, `getErrorCode`, and `ErrorCode` type.
3. **`website/content/docs/reference/error-codes.md`**: add a "SDK Error Codes" section mapping
   each class to its code.

---

## 17. Watch Mode for `vellar inspect` (#461)

We implement `watchTransaction` and `createHorizonTxStatusReader` inside
[contrib/inspect-watch-mode.ts](inspect-watch-mode.ts), with tests in
[contrib/inspect-watch-mode.test.ts](inspect-watch-mode.test.ts).

### What It Does
- **Uses `waitForTransaction` from `src/tx-status.ts`** — does NOT write a second polling loop.
- **Polls until the transaction reaches a final state or a timeout**, printing status transitions
  rather than repeating the same line, so the output is readable when piped to a log.
- **Supports `--json`**, emitting one line per transition so a script can consume it as a stream.
- **Exit codes distinguish success (0), failed (1), and timed out (2)**. A timeout is not a
  failure of the transaction and is not reported as one.
- **Configurable timeout** with a default of 5 minutes, justified against settlement latency
  (typically 5-10 seconds on testnet, longer under load).

### Integration into Core
1. **`packages/cli/src/commands/inspect.ts`**: add `--watch` and `--timeout <ms>` options. When
   `--watch` is set, call `watchTransaction` instead of the one-shot lookup.
2. **`packages/cli/src/commands/inspect.test.ts`**: add tests for the watch mode, including
   timeout behavior and exit codes.

---

## 18. Facilitator Capability Probe (#462)

We implement `probeFacilitator`, `checkCapabilityMismatches`, and formatting helpers inside
[contrib/facilitator-capability-probe.ts](facilitator-capability-probe.ts), with tests in
[contrib/facilitator-capability-probe.test.ts](facilitator-capability-probe.test.ts).

### What It Does
- **Queries the facilitator** for its supported networks, schemes, and fee-sponsorship posture,
  without signing anything or reading a key.
- **Compares the result against local configuration** and reports mismatches plainly. A facilitator
  settling on testnet against a mainnet configuration is the error this catches early.
- **Treats every field as untrusted seller-controlled data**, following the discipline in
  `src/x402-untrusted.ts`.
- **Returns null when the facilitator does not expose a capability endpoint**, rather than
  inferring capability from a 402.
- **Shared implementation** for both SDK and CLI.

### Integration into Core
1. **New SDK module** (`src/facilitator-capabilities.ts`): move the implementation from contrib,
   export `probeFacilitator`, `checkCapabilityMismatches`, `FacilitatorCapabilities`, and
   `CapabilityMismatch`.
2. **`src/index.ts`**: export the new module.
3. **`packages/cli/src/commands/`**: add a `capabilities` command that calls `probeFacilitator`
   and formats the output (text and `--json` modes).
## 15. CLI Secret-Leak Failure Matrix (#451)

We implement [contrib/cli-secret-redact/cli-output.ts](cli-secret-redact/cli-output.ts)
with tests in [contrib/cli-secret-redact/cli-secret-leak.test.ts](cli-secret-redact/cli-secret-leak.test.ts).

### What It Does
- **Routes every CLI output path through a redactor**: stdout, stderr, the `--json` envelope,
  and error messages from dependencies.
- **Reuses the same approach** as the MCP payer's `output.ts` (exact-match registry + shape
  pattern for Stellar secret seeds `S…`), so the two implementations stay in sync.
- **Never prints a stack trace** on a path that could carry argument values — `formatError`
  emits name and message only, matching the payer's reasoning.

### Test Matrix
Each failure mode drives a DIFFERENT path through the output module and captures all three
channels (result, stdout, stderr):
- Error message quoting the secret (network throw)
- stderr log containing the secret
- stdout log containing the secret
- JSON envelope containing the secret
- Non-Error throw carrying the secret
- Object throw carrying the secret
- Guards-the-guard: asserts a leak IS caught when redact is bypassed

### Integration into Core
1. **CLI commands** (`packages/cli/src/commands/*.ts`): replace direct `console.error` / `console.log`
   with `logStderr` / `logStdout` / `jsonStdout` from this module.
2. **CLI startup** (`packages/cli/src/bin.ts`): call `registerSecret(secret)` once, before any
   command handler runs.
3. **`packages/cli/src/commands/pay.ts`**: wrap the `catch (err)` handler with `formatError`
   instead of `err instanceof Error ? err.message : String(err)`.

---

## 16. Offline Signing Path for Air-Gapped Agent Keys (#452)

We implement [contrib/offline-signing/offline-signer.ts](offline-signing/offline-signer.ts)
with tests in [contrib/offline-signing/offline-signer.test.ts](offline-signing/offline-signer.test.ts).

### What It Does
A three-part split of the existing signing flow from `src/x402-signer.ts`:
1. **`exportPayload`** — produces the exact bytes to be signed, derived from the same
   `buildAuthorizationEntryPreimage` and `hash` path the inline signer uses. Runs
   `assertAuthEntryInvocation` FIRST (V-1: hostile RPC cannot get an operator to sign
   a redirected payment offline).
2. **`assembleSignature`** — accepts a raw ed25519 signature and assembles the smart-wallet
   signature map, including policy co-signers in the correct ScVal order.
3. **`signOffline`** — convenience wrapper combining both for round-trip testing.

### Test Coverage
- **Byte-identity**: offline round trip produces a signature byte-identical to the inline
  `createSessionKeySigner` for the same input.
- **Policy co-signers**: verifies ScVal ordering with unsorted policy addresses.
- **V-1 guard**: rejects redirected recipient and contract on the export path.
- **Payload inspection**: exports token, recipient, amount, and expiration ledger.

### Integration into Core
Export `exportPayload` and `assembleSignature` from `src/x402-signer.ts` so offline signers
can import them without duplicating the encoding logic.

---

## 17. Deterministic Replay of Recorded x402 Sessions (#453)

We implement [contrib/rpc-replay-harness/rpc-replay.ts](rpc-replay-harness/rpc-replay.ts)
with tests in [contrib/rpc-replay-harness/rpc-replay.test.ts](rpc-replay-harness/rpc-replay.test.ts).

### What It Does
- **Record mode**: captures real RPC request/response pairs, stripping secrets before writing.
- **Replay mode**: serves recorded interactions deterministically, matched by method AND params.
- **Strict matching**: fails loudly on an unmatched request rather than returning an empty
  result — a silently empty simulation is exactly the failure mode that produces confusing
  test output.
- **Secret guarantee**: `assertNoSecretsInRecording` verifies no secret appears in a fixture
  before writing it to disk. Recording also strips anything matching a Stellar secret seed shape.

### How to Re-Record Against Testnet
```ts
import { recordInteractions, assertNoSecretsInRecording } from "./rpc-replay.js";

const recordings = await recordInteractions(
  [{ method: "simulateTransaction", params: { transaction: "..." } }],
  { rpcUrl: "https://soroban-testnet.stellar.org", secrets: [process.env.SECRET!] },
);
assertNoSecretsInRecording(recordings, [process.env.SECRET!]);
// Write to fixtures/soroban-rpc-recording.json
```

### Integration into Core
Refactor `packages/mcp-x402-payer/test/hostile-rpc.test.ts` to use `createReplayHandler`
instead of its inline HTTP server stub. The harness handles the same recording format.

---

## 18. Multi-Asset Selection for x402 Payment Decisions (#454)

We implement [contrib/x402-multi-asset/multi-asset-selector.ts](x402-multi-asset/multi-asset-selector.ts)
with conformance vectors in [contrib/x402-multi-asset/multi-asset-selector.test.ts](x402-multi-asset/multi-asset-selector.test.ts).

### The Bug
`selectRequirements` in `src/x402-guards.ts` picks the cheapest allowed option by comparing
`parseAmount(a.amount) < parseAmount(cheapest.amount)`. This is correct within a single asset,
but when candidates span multiple assets (e.g. 100 USDC vs 500 XLM), it compares numbers
that have no common unit — the cheaper-looking option wins by accident of magnitude.

### What It Does
- **Single-asset case**: picks the cheapest within that asset (same behavior as current code).
- **Multi-asset case with preference**: uses an ordered `preferredAssets` list — the first
  preferred asset among the candidates is selected, then the cheapest within that asset.
- **Multi-asset case without preference**: refuses with a clear error explaining that amounts
  are not comparable across assets. Refusing is more defensible than guessing.
- **Never compares base-unit amounts across assets** — the correctness bug this issue documents.

### Conformance Vectors
- Single-asset cheapest pick
- Multi-asset refusal without preference
- Multi-asset selection with preference
- Cheapest within preferred asset
- Fall-through preference list
- Empty preference list (same as omitted)
- None of the preferred assets offered
- Documents the current bug (100 TOKEN_A vs 500 TOKEN_B)

### Integration into Core
Replace the `reduce` in `selectRequirements` (src/x402-guards.ts:142-144) with
`selectWithAssetPreference` when candidates span multiple assets, or add an optional
`preferredAssets` field to `X402PayOptions`.

---

## 19. Workspace Release Safety Proposals (#623, #624, #625, #628)

The executable proposal in
[contrib/workspace-release-safety/](workspace-release-safety/README.md) covers:

- dependency-range compatibility and stale-minimum detection across workspaces;
- a Changesets adoption plan that preserves the detailed root changelog;
- isolated tarball installation and smoke checks for the CLI and MCP payer;
- README installation-name checks against each package manifest.

All implementation targets outside `contrib/` are documented as maintainer
integration steps and are intentionally unchanged.

---

## 20. Operational Hardening Proposals: Dist Console Scan, MCP Payer Metrics, Key Rotation Runbook, CLI Output Stability (#670, #676, #681, #683)

Four self-contained reference implementations addressing operational
hardening and reliability gaps, batched into one submission since each is
small and none depends on another.

### #670: Dist bundle console scan

[contrib/dist-console-scan/](dist-console-scan/README.md) is a script that
scans a built `dist/` bundle for accidental `console.log`/`debug`/`warn`
calls, so a stray debug statement in the signing path (or anywhere
transitively bundled into it) cannot leak a signed transaction's XDR to
every consumer's browser console.

**What It Does**: scans every built `.js`/`.cjs` file for the three
flagged console methods (never `console.error`, which is normal, reviewed
error-surfacing behavior), with an exact file+line allowlist for an
already-reviewed call. Pure scanning logic is unit tested against in-memory
content; the folder also ships a clean and a leaky fixture directory for a
manual CLI run.

**Integration into Core**: copy the script and test to `scripts/`, add an
npm script (`check:dist-console`), and wire it into `.github/workflows/ci.yml`
after `npm run build`. Note: at the time of this submission, `npm run build`
itself fails on two pre-existing, unrelated bugs (a malformed docblock in
`src/x402-signer.ts` and a nonexistent `Transaction.fromXDR` call in
`src/tx-rpc.ts`) that a maintainer needs to fix first for this check to run
against a real bundle; see the folder's README for specifics.

### #676: MCP payer Prometheus metrics endpoint

[contrib/mcp-payer-metrics/](mcp-payer-metrics/README.md) is an opt-in
Prometheus text-format metrics endpoint for `packages/mcp-x402-payer`,
tracking cumulative confirmed spend (by asset, bigint-precise), payment
success count (by asset), payment failure count (by error reason), and
session-ceiling rejections (by asset).

**What It Does**: `createPayerMetrics()` plus an HTTP server bound to
`127.0.0.1` only (never every interface, since the endpoint has no auth of
its own), disabled unless a caller opts in. Tests cover empty-state
rendering, a simulated payment sequence, multi-asset and multi-reason
series staying distinct, bigint precision past `Number.MAX_SAFE_INTEGER`,
label escaping, and the HTTP server's GET/non-GET/bind-address behavior.

**Integration into Core**: add `metricsPort?: number` to `PayerConfig` in
`packages/mcp-x402-payer/src/config.ts` parsed from a new
`VELLAR_X402_METRICS_PORT` env var (undefined by default), add `metrics?:
PayerMetrics` to `ServerDeps` in `src/server.ts` and call it from the
`x402_pay`/`x402_pay_and_call` handlers' existing try/catch blocks, and
wire it up in `src/bin.ts`. Exact line references are in the folder's
README.

### #681: Signer key rotation runbook

[contrib/rotate-mcp-payer-key/](rotate-mcp-payer-key/rotate-mcp-payer-key.md)
is an operator-facing runbook for rotating `vellar-mcp-x402-payer`'s one
signer key if it is suspected compromised, covering both the layer 1 (hot
wallet, no on-chain revocation exists) and layer 2 (smart-account session
key, revocable via `wallet.agents.revoke`) configurations.

**What It Does**: walks through provisioning a new key, the brief
intentional overlap window, revoking the old key on-chain (the step that
actually stops a compromised layer-2 key from spending), why the in-memory
spend ledger needs no migration on restart, and how to confirm the
rotation took. An accompanying acceptance test
(`rotate-mcp-payer-key.ts`/`.test.ts`, following the same mock-runtime
pattern as `contrib/examples/agent-key-lifecycle`) proves the documented
mint-overlap-revoke sequence is executable in order against a mock
`AgentKeyRuntime`.

**Integration into Core**: copy the runbook to
`website/content/docs/operators/rotate-mcp-payer-key.md` and link it from
the operator docs index; the acceptance test can move into
`contrib/examples/rotate-mcp-payer-key/` or stay here, a maintainer's call.

### #683: CLI output stability across Node versions

[contrib/cli-output-stability/](cli-output-stability/README.md) proves the
CLI's human-readable text output (`search`, `quote`, `inspect`) is a stable
contract that scripts can parse, via pure, exported render functions and
inline snapshot tests.

**What It Does**: `renderResource`, `renderChallenge`, and
`renderTransaction`, duplicated here as standalone pure functions matching
the real inline rendering logic in `packages/cli/src/commands/`. Snapshot
tests cover full/minimal entries, multiple `accepts` options, missing-field
fallbacks, description truncation, and the conditional `payTo`/fee-sponsorship
lines, and the folder's README documents the stable-vs-free-to-change
distinction (line order, labels, fallback text, and conditional-line
presence are the contract; ANSI styling and cosmetic whitespace are not).

**Integration into Core**: extract each command's inline `console.log`
sequence in `packages/cli/src/commands/{search,quote,inspect}.ts` into an
exported pure function matching this folder's `render.ts`, matching
`pay.ts`'s existing export-pure-helpers-for-testing pattern, move the
snapshot tests into each command's own test file, document the contract in
`packages/cli/README.md`, and add a `cli-output-stability` CI job running
`packages/cli`'s test suite across a Node 20/22 matrix.

All implementation targets outside `contrib/` across these four issues are
documented as maintainer integration steps above and in each folder's
README, and are intentionally unchanged by this submission.

---

## Batch CI check, README index, demo-seller funding and payment helper (#1106, #1107, #1112, #1113)

[contrib/vellar-sdk-1106-1107-1112-1113/](vellar-sdk-1106-1107-1112-1113/README.md)
adds a check script that discovers every batch folder under `contrib/`, typechecks
its example files, and runs its tests (with a proposed CI step left as a patch),
a combined Friendbot XLM + testnet USDC funding setup for the deployed demo seller
following the documented two-step flow, and a demo-seller payment helper returning
the real `X402Settlement` shape.

## Demo-seller integration helper, testnet USDC acquisition, guard-inheritance tests, and x402 min-version audit (#1110, #1111, #1119, #1120)

[contrib/vellar-sdk-1110-1111-1119-1120/](vellar-sdk-1110-1111-1119-1120/README.md)
adds an opt-in integration helper exercising the documented demo-seller
payment flow via `wallet.x402.fetch`, a client helper automating the two-step
headless testnet USDC acquisition process with distinct errors per step,
tests confirming the demo-seller helper inherits the standard `maxAmount`/
`allowedAssets` guards, and an audit of the documented "vellar-sdk >= 0.4.0"
x402 minimum-version claim (no 0.4.0 tag or changelog entry exists in this
repo, so the audit verifies current capability presence instead and
discloses that limitation explicitly).

---

## Catalog health, settlement reconciliation and sponsor monitoring (#839, #841, #842, #843)

- **[contrib/issue-839/](issue-839/README.md)** (#839): `classifyCatalogHealth()`
  gives `/health`'s `reverifyPending` (transient, wait) and `unverifiableEntries`
  (permanent, fix the entries) distinct named classifications, and reports both
  when both are non-zero.
- **[contrib/issue-841-842/](issue-841-842/README.md)** (#841, #842):
  `reconcileSettlement()` uses Horizon as the tiebreaker for a settlement failure
  with a non-empty `transaction`: `successful: false` surfaces the typed
  never-retry error with the hash attached, and `successful: true` surfaces a
  `reconciliation-needed` state. Neither retries.
- **[contrib/issue-843/](issue-843/README.md)** (#843): a worked monitoring
  script that classifies the sponsor balance against the soft and hard floors,
  alerts on state changes, and can optionally (and only behind explicit guards)
  top the account back above the soft floor.

## Combined budget policy, key rotation, tumbling window, and simple balance display (#1100, #1101, #1102, #1103)

[contrib/vellar-sdk-1100-1101-1102-1103/](vellar-sdk-1100-1101-1102-1103/README.md)
adds a combined `maxAmount` + `allowedAssets` budget policy example against the
real `selectRequirements` decision layer, a `RotatingSigner` demonstrating
agent key rotation mid-payment-loop without interrupting settlement, a
runnable tumbling spend-window reset demo using the real
`predictSpendWindowRefusal` estimate helper, and a simple balance display
composing `formatTokenAmount` with `createBalanceService` across differently
decimaled assets.

## Friendbot funding flow, wallet-ready pay button, classic-vs-smart-account comparison, budget-to-maxAmount config (#1104, #1105, #1108, #1109)

[contrib/vellar-sdk-1104-1105-1108-1109/](vellar-sdk-1104-1105-1108-1109/README.md)
adds a Friendbot funding flow for a fresh testnet account, a UI pay-button
state machine guarded by the real `WalletNotReadyError`, a side-by-side
smart-account-vs-classic-keypair signature-shape comparison, and the
decimals-aware `maxAmount` helper composed into a real `X402PayOptions`
config for both a 7-decimal and a 2-decimal asset.
