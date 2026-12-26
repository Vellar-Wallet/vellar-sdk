# MCP payer: limit rejections, funded simulation source, SDK minimum, and a shared error base

Reference implementations for four `vellar-sdk` issues. They live in
`contrib/` because external PRs may only change that directory
(`CONTRIBUTING.md` rule 3). Changes the issues need outside `contrib/` are
prepared as patches in [`proposed/`](proposed/). All four patches apply cleanly
to `dev`, in the order given below.

| Issue | Deliverable | Files |
| --- | --- | --- |
| #1080 | Tests that `x402_pay` surfaces the SDK's `MaxAmountExceededError` distinctly from the payer's `SessionCeilingExceededError`, in both directions, plus a classifier for caught errors and for tool output | `payer-limit-rejections.ts`, `payer-limit-rejections.test.ts`, README section in `proposed/mcp-x402-payer.patch` |
| #1081 | Startup check that refuses to start the payer on an unfunded, malformed or payer-owned `simulationSourceAccount`, with the funded-account helper it uses | `funded-account.ts`, `payer-startup.ts`, `payer-startup.test.ts`, `proposed/mcp-x402-payer-simulation-source.patch` |
| #1082 | The payer's own minimum `vellar-sdk`, measured against every published release, with a test that keeps the doc page, `package.json` and the real imports in agreement | `payer-sdk-version.ts`, `payer-sdk-version.test.ts`, `fixtures/published-vellar-sdk-exports.json`, `record-published-exports.mjs`, `proposed/VELLAR-SDK-VERSION.md` |
| #1084 | `VellarError`, a shared base with a required, stable `code`. Includes a static scan of every exported error class and the `CONTRIBUTING.md` rule | `vellar-error.ts`, `error-shape-scan.ts`, `error-shape.test.ts`, `proposed/src-vellar-error.patch`, `proposed/CONTRIBUTING.patch` |

```sh
npx vitest run contrib/vellar-sdk-1080-1081-1082-1084
```

93 tests. All are hermetic except one group in `payer-startup.test.ts`, which
runs the real `@stellar/stellar-sdk` RPC client against a loopback JSON-RPC
server on `127.0.0.1`.

## Findings

- **#1082. The documented minimum and the declared range are both wrong, and
  they disagree with each other.** The payer README says `vellar-sdk` ≥ 0.4.0.
  `package.json` declares `^0.6.1`. Neither is enough. I unpacked every
  published release (0.4.0 to 0.6.2) and checked what the payer imports
  against each one:
  - 0.4.0 and 0.5.0 have no `x402-guards` or `x402-untrusted` subpath.
  - 0.6.0 to 0.6.2 have both, but **no release ships `vellar-sdk/log-level`**.
    `src/output.ts` imports it when the module loads.

  So `npm install vellar-mcp-x402-payer` can resolve 0.6.1 or 0.6.2, and the
  payer then dies with `ERR_PACKAGE_PATH_NOT_EXPORTED` before `version-guard.ts`
  runs. The guard only checks the SDK-level 0.4.0 floor anyway. The effective
  minimum is the next release cut from `dev`, so the patch sets it to
  **0.6.3** in the doc page, the README and `package.json` (`^0.6.3`). If that
  release gets a different number, change `MCP_PAYER_MINIMUM_VELLAR_SDK_VERSION`
  and the doc page, and the test will check the rest.
- **#1081. The payer has no simulation source setting today.** The
  smart-account path simulates from `NULL_ACCOUNT`, and the official path from
  the payer's own key. The funded-account helper from #958 is not on `dev`
  either. This folder adds both:
  - an optional `VELLAR_X402_SIMULATION_SOURCE`, checked before anything is
    served;
  - a minimal helper with the same contract.

  The helper uses `getLedgerEntries`, not `rpc.Server.getAccount`, because
  `getAccount` reports **any** failure as "Account not found". With
  `getAccount`, an RPC outage would show up as an unfunded account. Here, an
  outage has its own error. There was no startup self-test checklist in the
  README, so the patch adds a "Startup checks" section and cross-references
  #611.
- **#1080.** The two limits are already distinct by class. This adds the
  tests the issue asks for, in both directions, through the real MCP tool
  handler. It also pins the precedence: the SDK guard runs first, so a price
  over **both** limits surfaces `MaxAmountExceededError`.
- **#1084.** `dev` has 49 exported error classes in `src/` and
  `packages/mcp-x402-payer/src/`. None share a base, and only `WalletApiError`
  and `MainnetConfigError` carry a `code`. `src-vellar-error.patch` adds
  `VellarError` to the root export and moves the batch's existing errors onto
  it:
  - six in `x402-types.ts`
  - five in the payer's `errors.ts`

  Codes reuse the typed error catalog (`contrib/structured-error-codes.ts`,
  #747) wherever it already names the class. `X402SdkVersionError` gets the
  shape (a `code` field) but not the base class, because it has to work when
  `vellar-sdk` is too old to export one. Expiration, credential-type and
  agent-key errors are not on `dev` yet. The ratchet test makes them extend
  `VellarError` when they land.
- **Verified by mutation.** Running the session ceiling before the SDK guard
  fails the precedence test. Not awaiting the startup check fails 9 of 16
  startup tests.

## Applying the `proposed/` changes (maintainer)

Apply them in this order. Later patches build on earlier ones:

```sh
git apply contrib/vellar-sdk-1080-1081-1082-1084/proposed/src-vellar-error.patch                  # #1084: VellarError + batch errors migrated
git apply contrib/vellar-sdk-1080-1081-1082-1084/proposed/mcp-x402-payer.patch                    # #1080 #1081 #1082: README, VELLAR-SDK-VERSION.md, ^0.6.3
git apply contrib/vellar-sdk-1080-1081-1082-1084/proposed/mcp-x402-payer-simulation-source.patch  # #1081: check wired into bin.ts, with tests
git apply contrib/vellar-sdk-1080-1081-1082-1084/proposed/CONTRIBUTING.patch                      # #1084: "Adding a typed error"
```

I applied all four to `dev` and checked the result:

- `tsc` reports the same errors as unpatched `dev`.
- `npm test` over `src` and `packages` has the same failures as unpatched
  `dev`.
- This folder's 93 tests still pass against the patched tree. They detect that
  the patches are applied and switch from checking the patch text to checking
  the real files.

After applying:

- point `payer-sdk-version.test.ts` at
  `packages/mcp-x402-payer/VELLAR-SDK-VERSION.md` instead of the `proposed/`
  copy;
- import `VellarError` from `../../src/vellar-error` and delete the copy here.

The simulation-source patch needs `VellarError` from `vellar-sdk`, so it ships
with the same release as the range bump.

To wire the version check into CI on its own, the test is the check:
`npx vitest run contrib/vellar-sdk-1080-1081-1082-1084/payer-sdk-version.test.ts`.
It already runs in the `npm test` CI job. When a new `vellar-sdk` is published,
re-record the fixture with `record-published-exports.mjs`. Its header has the
commands.

## State of `dev` when this was written

None of this is caused by the change, which only adds files under `contrib/`:

- `tsc --noEmit` reports syntax errors in `src/session.test.ts` and
  `src/x402-signer.test.ts`. It also reports missing `MEASURED_FEE_BIDS` /
  `MeasuredPaymentType` exports from `src/x402-budget-attributes.ts`, and a
  duplicate `FeeExceedsMaximumError` export (it is defined in both
  `x402-types.ts` and `x402-client.ts`).
- `npm test` has 10 failing files on `dev`, mostly `src/x402-client.test.ts`,
  for the same reasons.
- `packages/mcp-x402-payer/test/settlement-trust.test.ts` "sanitises a hostile
  Content-Type" takes about 1.8s alone but can exceed vitest's 5s default under
  full-suite load.
