# Issues #1030, #1031, #1032, #1033

Tests and docs for silent reconnect, optional `serverSessionId`, and `authMethod` literal.

| Issue | File | What it covers |
| --- | --- | --- |
| #1030 | `keyid-resumption.test.ts` | keyId resumption skips WebAuthn discovery; falls back without wiring |
| #1031 | `silent-reconnect-docs.md`, `silent-reconnect-example.ts`, `silent-reconnect-example.test.ts` | Worked example: persist `session.keyId`, reload, silent reconnect |
| #1032 | `server-session-id-optional.test.ts` | `serverSessionId` is never required for create/connect/pay |
| #1033 | `auth-method-literal.test.ts` | `authMethod` is always the literal `"passkey"` |

## Out-of-scope (requires maintainer action)

The following changes are documented here but require edits outside `contrib/`
(src/ and website/), which contributor PRs may not touch:

1. **`src/types.ts`** — `WalletSession.serverSessionId` comment: clarify it is a
   fully optional, host-defined field (already marked `?`, but the comment could
   be expanded). `authMethod` comment: note it is a literal `"passkey"` today and
   may support additional values in the future; consumers should write
   forward-compatible branching (`switch` with a `default` case).

2. **`src/client.ts` / `src/passkeykit-connector.ts`** — `connect()` doc comment:
   clarify silent reconnect is conditional on host wiring (persist `keyId`,
   pass into kit constructor).

3. **`website/content/docs/wallet-methods.md`** — cross-link to
   `silent-reconnect-docs.md` where `keyId` is first introduced.
