# Proposed addition to `website/content/docs/reference/error-codes.md` (#1055)

> Contributor PRs may only touch `contrib/` (`CONTRIBUTING.md` rule 3).
> Apply the row and section below to `website/content/docs/reference/error-codes.md`
> when promoting `TemporaryAgentKeyShedError` into `src/`.

## Row to add under `## SDK errors (wallet.x402)`

| Error | When thrown | Money moved? | Retryable |
| --- | --- | --- | --- |
| `TemporaryAgentKeyShedError` | A `store: "temporary"` agent key was evicted by the wallet contract at its Soroban temporary-storage TTL and is no longer present on-chain. | No | No — a shed temporary key cannot be revived; mint a fresh key with `wallet.agents.mint(...)` |

## Section to add after the `FeeExceedsMaximumError` note under `## SDK errors (wallet.x402)`

### `TemporaryAgentKeyShedError` (shed temporary-store agent key)

`wallet.agents.mint({ ..., store: "temporary" })` creates a cheaper on-chain
signer stored in Soroban temporary storage. Unlike `store: "persistent"` keys,
the wallet contract may shed a temporary signer entry once its storage TTL
elapses.

When a `createSessionKeySigner` constructed from a shed temporary key attempts
to sign and pay, the facilitator's re-simulation reports that the temporary
signer entry is no longer present (`temporary_signer_shed`,
`temporary_key_shed`, `signer_ttl_expired`, or `temporary_entry_expired`). The
SDK surfaces this as `TemporaryAgentKeyShedError` (`code:
"TEMPORARY_AGENT_KEY_SHED"`, `retryable: false`) rather than letting it appear
as an opaque on-chain rejection.

| Failure mode | Error class | Cause | Recovery |
| --- | --- | --- | --- |
| Temporary-store key evicted at storage TTL | `TemporaryAgentKeyShedError` | Soroban temporary entry expired and was shed by the wallet | Mint a fresh key with `wallet.agents.mint(...)` (use `store: "persistent"` for long-lived agents). A shed temporary key cannot be revived. |
| Agent key explicitly removed | `PaymentRejectedError` (revoked/signer reason) | Owner called `wallet.agents.revoke(publicKey)` | Expected remote kill; mint a new key only if access should be restored. |
| Generic settlement failure | `SettlementFailureError` / `settle_exact_stellar_*` | RPC submission or on-chain execution failure | Inspect the `transaction` field in the settle header before retrying (see [The settle failure taxonomy](#the-settle-failure-taxonomy)). |

> **Note:** Nothing moved on-chain when `TemporaryAgentKeyShedError` fires —
> the payment was rejected during re-simulation before settlement. Do not retry
> with the same signer; generate a new ed25519 keypair and mint it with
> `wallet.agents.mint(...)`.
