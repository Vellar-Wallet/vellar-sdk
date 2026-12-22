# Typed errors: docs check, generator, pinned codes, and MCP payer startup diagnostic

Reference implementations for four `vellar-sdk` issues. They live in `contrib/`
because external PRs may only change that directory. Every change the issues need
outside `contrib/` is in [`proposed/`](proposed/) as a patch that applies cleanly
to `dev`.

| Issue | Deliverable | Files |
| --- | --- | --- |
| #1083 | Runs the MCP payer's startup failure path when `createVellarWallet` throws `X402NotConfiguredError`. Checks that the stderr line names the missing field, that secrets are redacted and no stack is printed, and that this path stays identical to `bin.ts` | `mcp-startup-diagnostic.ts`, `mcp-startup-diagnostic.test.ts`, `proposed/mcp-payer-readme.patch` |
| #1085 | Scans `src` for every exported `Error` subclass and fails when error-codes.md has no entry for one. Errors from before this batch are on a frozen allowlist that may only shrink | `error-docs-check.ts`, `error-docs-check.test.ts`, `proposed/ci.patch`, `proposed/contributing.patch` |
| #1086 | Generates error-codes.md's "Stable error codes" table from the real classes. It reads each class's `code` field from the shared base type, and in check mode fails when the page has drifted | `error-codes-generator.ts`, `error-codes-generator.test.ts`, `proposed/website-docs.patch` |
| #1087 | Imports X402NotConfiguredError, MaxAmountExceededError, AuthEntryExpiredError and UnsupportedCredentialTypeError by name. Checks each code against a hard-coded value and against the table at the top of error-codes.md | `pinned-error-codes.test.ts` |
| shared | The registry of this batch's errors, the shared base type, and the two new error classes | `batch-errors.ts`, `batch-errors.test.ts`, `proposed/src-batch-errors.patch` |

```sh
npx vitest run contrib/vellar-sdk-1083-1085-1086-1087
```

Everything is hermetic: no network, no build step.

## Findings

- **No shared base type and no `code` field existed.** #1084 (open) is meant to
  add the base type. `VellarTypedError` here is a minimal stand-in for it, and the
  codes for errors that already existed reuse the values in
  `contrib/structured-error-codes.ts`, so no second scheme is introduced.
- **The expiration and credential-type errors did not exist.** The signer threw a
  plain `Error` for a non-V1 credential. `UnsupportedCredentialTypeError` keeps the
  same message, so swapping it in changes no existing assertion.
  `AuthEntryExpiredError` is new.
- **The MCP payer never calls `createVellarWallet`.** Its startup failures are
  its own `ConfigError`. The harness runs a wallet-backed startup through the
  same steps as `bin.ts`, and two tests pin those steps to `bin.ts` so the two
  cannot drift apart.
- **`X402NotConfiguredError` echoes the raw `rpcUrl`.** A secret pasted into
  `rpcUrl` appears in full in the SDK's error message. The payer's `formatError`
  redactor is the only thing that keeps it out of stderr, and a test now pins that.
- **32 exported `src` errors have no error-codes.md entry** today, although
  `UNDOCUMENTED_SDK_ERRORS` in `contrib/structured-error-codes.ts` says none do.
  They are on `KNOWN_UNDOCUMENTED`. Documenting one makes the check fail until
  it is removed from that list.
- The tests were mutation-checked. Dropping a doc row fails 4 tests, printing the
  raw message instead of `formatError` fails 3, and changing a code fails 10.

## Applying the `proposed/` changes (maintainer)

```sh
git apply contrib/vellar-sdk-1083-1085-1086-1087/proposed/src-batch-errors.patch   # base type, codes, AuthEntryExpiredError, UnsupportedCredentialTypeError
git apply contrib/vellar-sdk-1083-1085-1086-1087/proposed/website-docs.patch       # generated "Stable error codes" table
git apply contrib/vellar-sdk-1083-1085-1086-1087/proposed/ci.patch                 # CI step
git apply contrib/vellar-sdk-1083-1085-1086-1087/proposed/contributing.patch       # same-PR documentation rule
git apply contrib/vellar-sdk-1083-1085-1086-1087/proposed/mcp-payer-readme.patch   # startup diagnostics section
```

All 72 tests pass both before and after `src-batch-errors.patch`. After that
patch, point the two new classes in `batch-errors.ts` at `../../src/x402-types`.
After `website-docs.patch`, the checks read the live page instead of
`proposed/error-codes.md`, which can then be deleted. The new classes are not yet
exported from the package root. Whether they join `EXPERIMENTAL_EXPORTS` is a
maintainer call.
