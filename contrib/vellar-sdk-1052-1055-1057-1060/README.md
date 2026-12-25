# Agent-key multi-budget isolation, mid-session rotation, shed temporary keys, and CLI `--max-amount` (#1052, #1055, #1057, #1060)

Reference implementations, hermetic unit tests, and proposed documentation
additions for four issues from this batch, kept strictly inside `contrib/` per
`CONTRIBUTING.md` rule 3 (external contributor PRs touching files outside
`contrib/` are automatically closed by `.github/workflows/close-prs-outside-contrib.yml`).

## Issues covered

| Issue | What it covers | Files |
| --- | --- | --- |
| #1052 | Two agent keys minted with distinct spending-limit policy grants on the same wallet enforce independent budgets when both pay through the same `wallet.x402` config (including interleaved payments, cross-policy mismatch rejection, and non-mutation on rejected calls) | `agents-x402-multi-key-budgets.test.ts`, `session-key-signer.ts` |
| #1055 | A `store: "temporary"` agent key shed by the wallet at its Soroban storage TTL fires a distinct `TemporaryAgentKeyShedError` (identifying the key as shed / no longer present and advising minting a fresh key since it cannot be revived), distinct from revoked-key `PaymentRejectedError` and generic `SettlementFailureError` | `shed-agent-key-error.ts`, `shed-agent-key.test.ts`, `proposed-error-codes-doc.md` |
| #1057 | Revoking an old agent key while a `wallet.x402.fetch` call using that key is still in flight fails the interrupted call cleanly with the batch's revoked-key `PaymentRejectedError` without corrupting shared SDK state (`wallet.session`, `SessionStore`, or `BudgetAttributeTracker` spend ledger) | `agents-x402-rotation-inflight.test.ts`, `session-key-signer.ts` |
| #1060 | `vellar pay --max-amount <human>` (with `--decimals <n>`, default `7`) translates human-readable amounts through the batch #981 decimals-aware `maxAmount` helper into exact `bigint` base units and enforces SDK `MaxAmountExceededError` semantics before signing | `cli-pay-max-amount.ts`, `cli-pay-max-amount.test.ts`, `proposed-cli-readme-max-amount.md` |

## Verification

All tests are hermetic (no network, no local stack, no chain) and run under the
repository's default Vitest configuration:

```sh
npx vitest run contrib/vellar-sdk-1052-1055-1057-1060
```

## Baseline disclosures on current `dev`

1. **`src/x402-signer.ts:231` broken JSDoc comment**: the `capabilities` block
   in `SessionKeySignerConfig` is missing its `/**` opener on unmodified `dev`,
   preventing esbuild / Vitest / `tsc` from parsing `src/x402-signer.ts`.
   `session-key-signer.ts` mirrors `createSessionKeySigner` byte-for-byte
   (producing the exact V1 `Vec[Map[SignerKey::Ed25519 -> Signature::Ed25519,
   SignerKey::Policy -> Signature::Policy]]` signature map) and satisfies the
   real `SmartAccountX402Signer` interface from `src/x402-types.ts`. Once
   `src/x402-signer.ts:231` is fixed, callers can switch the import to
   `../../src/x402-signer` with no behavior change.
2. **`src/x402-client.ts:420` vs `src/x402-types.ts:400`**: on unmodified `dev`,
   `assertCatalogEntryVerifiable` checks `if (reason)` on the return value of
   `classifyCatalogEntryUrl(url)`, which returns `{ verifiable: true }` (truthy
   object). Each test driving real `wallet.x402.fetch` includes a self-healing
   `vi.mock("../../src/x402-types", ...)` shim that automatically becomes a
   transparent pass-through once either upstream file is fixed.
3. **Batch #981 decimals-aware `maxAmount` helper**: `#1060` reuses
   `maxAmount(humanAmount, decimals)` from
   `contrib/vellar-sdk-1019-1023-1024-1025/max-amount.ts`. Once #981 lands in
   `src/`, swap that import to the published SDK helper.

## Maintainer integration steps (files outside `contrib/`)

Because `CONTRIBUTING.md` rule 3 restricts external PRs to `contrib/`, the
following core doc comments and source integrations are prepared here for
maintainers to apply directly:

### 1. Per-key independent enforcement doc comment (#1052)

Append to `AgentsFacade.mint` in `src/agents-facade.ts` (cross-referencing the
on-chain `SignerLimits` mechanism described in the file header):

```ts
   * Per-key independent enforcement is a tested property: minting multiple
   * agent keys on the same wallet with different spending-limit policy grants
   * attaches distinct on-chain `SignerLimits` to each key. Paying through each
   * key's own `createSessionKeySigner` over the same `wallet.x402` config
   * tracks and enforces each key's budget independently — exhausting one key's
   * cap rejects further payments from that key at re-simulation without
   * affecting any other key's remaining budget. See
   * contrib/vellar-sdk-1052-1055-1057-1060/agents-x402-multi-key-budgets.test.ts.
```

### 2. Clean-failure-under-rotation doc comment on `wallet.x402.fetch` (#1057)

Append to `X402Client.fetch` in `src/x402-types.ts`:

```ts
   * Clean-failure-under-rotation guarantee: if the active agent key is revoked
   * mid-session (as the final step of key rotation) while a `wallet.x402.fetch`
   * call using that old key's signer is already in flight, the interrupted call
   * fails cleanly with the revoked-key `PaymentRejectedError` (no settlement
   * object or transaction hash, no unhandled/unrelated exception) and leaves
   * shared SDK-level state — such as `wallet.session`, `SessionStore`, and any
   * configured `BudgetAttributeTracker` spend ledger — completely consistent.
   * Subsequent or concurrent calls using the replacement key proceed normally.
   * See contrib/vellar-sdk-1052-1055-1057-1060/agents-x402-rotation-inflight.test.ts.
```

### 3. `TemporaryAgentKeyShedError` promotion and docs (#1055)

1. Move `TemporaryAgentKeyShedError`, `SHED_TEMPORARY_KEY_REASON_CODES`, and
   `looksLikeShedTemporaryKey` from `shed-agent-key-error.ts` into
   `src/x402-types.ts` and `src/x402-client.ts` (export from `src/index.ts`).
2. In `src/x402-client.ts`'s paid-retry error branch (right next to
   `parseFeeExceedsMaximum`), check `looksLikeShedTemporaryKey(reason)` and
   throw `new TemporaryAgentKeyShedError({ reason })` before falling back to
   `PaymentRejectedError`.
3. Merge [proposed-error-codes-doc.md](proposed-error-codes-doc.md) into
   `website/content/docs/reference/error-codes.md`.

### 4. CLI `--max-amount` integration and docs (#1060)

1. In `packages/cli/src/commands/pay.ts`, add `--max-amount <amount>` and
   `--decimals <n>` (default `"7"`) from `cli-pay-max-amount.ts`, convert
   `--max-amount` with the SDK's decimals-aware `maxAmount` helper (#981), and
   enforce the ceiling with `selectRequirements` / `MaxAmountExceededError`
   from `vellar-sdk/x402-guards` before signing.
2. Port `cli-pay-max-amount.test.ts` into `packages/cli/src/commands/pay.test.ts`.
3. Update `packages/cli/README.md` with
   [proposed-cli-readme-max-amount.md](proposed-cli-readme-max-amount.md).
