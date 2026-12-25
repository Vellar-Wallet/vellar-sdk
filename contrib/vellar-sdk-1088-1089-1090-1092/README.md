# Error-code uniqueness, page contract tests, shared failure-mode fixtures

Issues #1088, #1089, #1090 and #1092. Everything lives in this folder.

```sh
npx vitest run contrib/vellar-sdk-1088-1089-1090-1092
```

| File | Issue | What it does |
|---|---|---|
| `fixtures/x402-error-fixtures.ts` | #1092 | **The canonical source for x402 and agent-key failure-mode test fixtures.** One entry per documented error condition: the mocked 402 requirement, the mocked facilitator response, the wallet config, and the typed error expected. |
| `harness.ts` | #1092 | Runs a fixture through the real `createVellarWallet` and `wallet.x402.fetch` / `wallet.pay`. Only the edges are faked (resource server, Soroban RPC, passkey kit, an echoing signer). |
| `doc-conditions.ts` | #1092 | Derives the documented conditions from the markdown of `x402.md`, `buyers/spend-controls.md` and `advanced.md`. |
| `fixture-coverage.test.ts` | #1092 | Fails if a documented condition has no fixture, if a fixture names a condition the docs dropped, or if a page contract test builds its own mocks. |
| `x402-contract.test.ts` | #1089 | The x402.md slice: every documented condition end to end, checked against the exact error class. |
| `spend-controls-contract.test.ts` | #1090 | The spend-controls.md slice. Keeps `MaxAmountExceededError` (client-side, before signing) apart from the on-chain spending-limit rejection (`PaymentRejectedError`, after signing). |
| `error-codes.ts`, `error-codes.test.ts` | #1088 | Every error class in `src/` and `packages/*/src` must have a code no other class shares. |
| `catalog-shim.ts`, `known-src-bugs.test.ts` | | Workaround for a bug on `dev`, explained below. |

## Using the fixtures

Tests for an x402 or agent-key failure mode take their mocks from
`fixtures/x402-error-fixtures.ts` and do not write new ones. To add a
documented condition, add an entry whose `covers` names it as `"<page>::<label>"`.
A label is any `SomethingError` identifier on the page, any `invalid_...`
facilitator code, the first cell of a row in an `| Error | ... |` table, or a
heading listed in `DOCUMENTED_ERROR_SECTIONS` (for failure modes described only
in prose, such as *Auth entry expiration*).

The advanced.md contract test (#1091, PR #1155) can switch to this library once
both land. The `advanced.md` entry is already here.

## What "code" means (#1088)

The SDK has no shared base error type and no per-class `code` field. Callers
branch on `error.name`, which every constructor sets to a string literal, so
that literal is the code. A subclass that never sets `this.name` inherits its
parent's code and is reported as a collision. The uniqueness requirement is
written into the comment at the top of `error-codes.ts`. There is no base type
in `src/` to put it on, and contributor PRs may not touch `src/`.

The scan finds 51 error classes and two collisions, both listed in
`KNOWN_COLLISIONS` with the reason. The test fails on any new collision, and on
any listed one that has been fixed:

- **`FeeExceedsMaximumError` is a bug.** `src/x402-client.ts` and
  `src/x402-types.ts` each declare their own unrelated class. The client throws
  its own copy, so `instanceof` against the exported one is false. This is why
  the `fee_exceeds_maximum` tests in `src/x402-client.test.ts` fail on `dev`.
- **`X402SdkVersionError`** is vendored into `packages/cli` and
  `packages/mcp-x402-payer` on purpose. It is the same logical error.

## Bug on dev: `wallet.x402.fetch` rejects every URL

`assertCatalogEntryVerifiable` in `src/x402-client.ts` treats the result of
`classifyCatalogEntryUrl()` as a reason string. `src/x402-types.ts` returns
`{ verifiable, reason }` instead, and that object is always truthy. As a result
every `wallet.x402.fetch` call throws
`CatalogEntryUnverifiableError("... ([object Object])")` before it sends a
request.

The contract tests cannot reach any documented condition past that point
without a fix in `src/`. They `vi.mock` that one function in `x402-types` so it
returns what its caller expects, and leave everything else as it is.
`known-src-bugs.test.ts` checks that the bug is still there against the
unmocked source. Once `src/` is fixed, that test fails: delete
`catalog-shim.ts`, the `vi.mock` lines, and that test.

## Notes

- The docs describe auth-entry expiry but give no facilitator reason code for
  it, so the fixture's reason text is illustrative. The test checks the SDK
  side: the signature is bound to `latest + offset`, the payment comes back as
  `PaymentRejectedError`, and the dead payload is not retried.
- Baseline: on `dev`, 123 tests in 43 files were already failing before this
  change. This folder adds 107 passing tests and no new failures.
