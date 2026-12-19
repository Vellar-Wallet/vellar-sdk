# Agent Key Token Scoping, Layered Policies, End-to-End Flow, and Zero-Downtime Rotation (#1050, #1051, #1053, #1056)

Deliverables for four related agent-key + x402 issues, kept strictly inside
`contrib/` per `CONTRIBUTING.md` rule 3 (external PRs touching files outside
`contrib/` are automatically closed by `.github/workflows/close-prs-outside-contrib.yml`).

| Issue | What it covers | Files |
| --- | --- | --- |
| **#1051** | Direct test proving an agent key minted for one specific token cannot be used via `createSessionKeySigner` to pay a `wallet.x402.fetch` challenge in a different, non-granted token (rejected at re-simulation with `PaymentRejectedError`, no settlement/hash) | `agent-token-scoping.test.ts` |
| **#1053** | Standalone doc page + unit tests explaining how client-side `maxAmount` (and `allowedAssets`) layers with multiple stacked on-chain co-signing policies (`spending-limit` + `verified-only`) inside `__check_auth`, with a 7-scenario worked table | `docs/layered-policy-guards.md`, `layered-policy-guards.test.ts` |
| **#1050** | Standalone doc page + runnable contrib example + unit tests connecting `AgentPolicyGrant` → `wallet.agents.mint` → `createSessionKeySigner` → settled `wallet.x402.fetch` end to end | `docs/agent-payment-end-to-end.md`, `mint-to-settled-x402-example.ts`, `mint-to-settled-x402-example.test.ts` |
| **#1056** | Standalone doc page + runnable contrib example + unit tests for rotating an agent key in a long-running x402 payment loop without downtime (`mint → verify → swap → drain → revoke`), covering rollback on every failure mode and emergency compromise revocation | `docs/agent-key-rotation.md`, `key-rotation-loop-example.ts`, `key-rotation-loop-example.test.ts` |
| Shared | Byte-identical V1 `createSessionKeySigner` compatibility loader and checksum-valid StrKey test harness | `session-signer-compat.ts`, `test-harness.ts` |

All test files run automatically under the hermetic Vitest suite (`npm test` picks up `contrib/**/*.test.ts`).

```sh
npx vitest run contrib/vellar-sdk-1050-1051-1053-1056/
```

## Notes on current `dev` compatibility

Two pre-existing `src/` merge bugs on `dev` (outside `contrib/`, so external PRs
cannot modify them) affect direct imports of `src/x402-signer.ts` and calls to
`x402Fetch` in `src/x402-client.ts`:

1. **`src/x402-signer.ts` line 213** is missing its `/**` opener above
   `capabilities`, which prevents Vite/esbuild from parsing the file directly.
   `session-signer-compat.ts` dynamically imports `src/x402-signer.ts` whenever
   it parses cleanly and falls back to a byte-identical V1 smart-account signer
   while the parse error exists.
2. **`src/x402-client.ts` line 404** (`assertCatalogEntryVerifiable`) checks
   `if (reason)` on the `{ verifiable: true }` object returned by
   `classifyCatalogEntryUrl` in `src/x402-types.ts`. Each test adapts
   `classifyCatalogEntryUrl` *only* while `assertCatalogEntryVerifiable` does
   not inspect `.verifiable`, and passes through verbatim once `src/x402-client.ts`
   is repaired.

Once both lines in `src/` are repaired, these tests seamlessly run against the
unmodified core modules with no edits required.

---

## Maintainer integration patches (outside `contrib/`)

Because `CONTRIBUTING.md` rule 3 prohibits external PRs from modifying `src/`
or `website/`, the exact cross-links, doc comments, file placements, and
navigation registrations required by these four issues are prepared below.

### 1. `src/agents-facade.ts` — cross-references (#1051, #1053)

**Module header comment (#1053):** append after the `grants` → `limits` comment
at the top of `src/agents-facade.ts`:

```ts
// For how stacked co-signing policies interact with the client-side `maxAmount`
// guard across every enforcement layer, see
// `website/content/docs/buyers/layered-policy-guards.md`.
```

**`AgentPolicyGrant` JSDoc (#1051):** extend the `AgentPolicyGrant` interface
comment in `src/agents-facade.ts`:

```ts
/**
 * Scopes an agent key to one specific SEP-41 token contract via on-chain
 * `SignerLimits` (`token -> [Policy(...)]`).
 *
 * Token-scoping enforcement is a tested property: a `createSessionKeySigner`
 * built from a key granted only for token A is rejected during facilitator
 * re-simulation (`PaymentRejectedError`, before settlement) when used to pay a
 * `wallet.x402.fetch` challenge denominated in a different token B. See
 * `contrib/vellar-sdk-1050-1051-1053-1056/agent-token-scoping.test.ts` (or
 * `src/agents-x402-enforcement.test.ts` once ported) and
 * `website/content/docs/x402.md` ("Re-simulation, not signature validation").
 */
export interface AgentPolicyGrant {
```

### 2. Move standalone doc pages into `website/content/docs/`

- `docs/layered-policy-guards.md` → `website/content/docs/buyers/layered-policy-guards.md` (#1053)
- `docs/agent-payment-end-to-end.md` → `website/content/docs/agent-tooling/agent-payment-end-to-end.md` (#1050)
- `docs/agent-key-rotation.md` → `website/content/docs/agent-tooling/agent-key-rotation.md` (#1056)

### 3. Docs navigation (`website/lib/docs-registry.ts`)

Note: this repository drives docs sidebar navigation from `DOC_PAGES` in
`website/lib/docs-registry.ts` rather than `meta.json`. Add these three entries:

Under **Buyers** (immediately after `buyers/spend-controls`):

```ts
  { slug: "buyers/layered-policy-guards", title: "Layered Spend Controls",
    nav: "Layered spend controls", section: "Buyers", tab: "guides",
    description: "How client-side maxAmount interacts with multiple stacked on-chain co-signing policies on one agent key." },
```

Under **Agent Tooling** (immediately after `agent-tooling/agent-keys`):

```ts
  { slug: "agent-tooling/agent-payment-end-to-end", title: "End-to-End Agent Payment Flow",
    nav: "End-to-end payment flow", section: "Agent Tooling", tab: "guides",
    description: "Complete worked flow from defining a policy grant and wallet.agents.mint through createSessionKeySigner to a settled wallet.x402.fetch payment." },
  { slug: "agent-tooling/agent-key-rotation", title: "Zero-Downtime Agent Key Rotation",
    nav: "Key rotation", section: "Agent Tooling", tab: "guides",
    description: "Rotate an agent key in a long-running x402 payment loop without downtime: mint, verify, swap, drain, then revoke." },
```

### 4. Cross-links in existing docs (#1050, #1053, #1056)

1. **`website/content/docs/buyers/spend-controls.md`** (#1053) — add under
   `## Next steps`:
   ```md
   - [Layered spend controls](./layered-policy-guards.md) — how `maxAmount` stacks with multiple on-chain co-signing policies
   ```

2. **`website/content/docs/agent-tooling/agent-keys.md`** (#1050, #1056) — add
   under `## Next steps`:
   ```md
   - [End-to-end agent payment flow](./agent-payment-end-to-end.md) — complete worked example from `mint` through `createSessionKeySigner` to a settled x402 payment
   - [Zero-downtime agent key rotation](./agent-key-rotation.md) — rotating a key inside a long-running x402 payment loop
   ```

3. **`website/content/docs/x402.md`** (#1050) — add a pointer at the end of
   `## Enabling x402` or `## Paying a resource`:
   ```md
   For a single worked example connecting policy grant definition,
   `wallet.agents.mint`, `createSessionKeySigner`, and a settled
   `wallet.x402.fetch` call in sequence, see
   [End-to-End Agent Payment Flow](./agent-tooling/agent-payment-end-to-end.md).
   ```

### 5. Optional core test port (#1051)

A maintainer may move `agent-token-scoping.test.ts` alongside #1048 and #1049 in
`src/agents-x402-enforcement.test.ts` once `src/x402-signer.ts` and
`src/x402-client.ts` are repaired on `dev`.
