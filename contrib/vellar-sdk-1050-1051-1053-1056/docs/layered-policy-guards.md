# Layered Spend Controls: `maxAmount` and Stacked Co-Signing Policies

> Every Vellar x402 agent payment passes through two distinct enforcement layers:
> a client-side `maxAmount` guard checked before anything is signed, followed by
> **every** on-chain policy contract attached to the agent key's `SignerLimits`
> inside the wallet's `__check_auth`.

By the end of this page you will understand the exact order in which client-side
guards and stacked on-chain co-signing policies execute, why all listed policies
must co-sign a transfer (logical **AND**), and how to trace which layer rejects
any hypothetical bad payment attempt.

## The combined enforcement stack

`wallet.agents.mint()` accepts an `AgentPolicyGrant` whose `policies` array lists
one or more policy contract IDs per token:

```ts
grants: [{ token: usdcSac, policies: [spendingLimitId, verifiedOnlyId] }]
```

On-chain, that mint maps to the wallet's `SignerLimits`:

```text
limits { usdcSac -> [Policy(spendingLimitId), Policy(verifiedOnlyId)] }
```

When the agent calls `wallet.x402.fetch(url, { maxAmount, allowedAssets })`, the
payment does not jump straight to the chain. It crosses two independent layers
in sequence:

```text
HTTP 402 + PaymentRequirements (asset, amount, payTo)
  │
  ▼
Layer 1 — Client-side guards (in the agent process, BEFORE signing)
  1a. allowedAssets (if set)  ──► rejects with DisallowedAssetError   (nothing signed)
  1b. maxAmount               ──► rejects with MaxAmountExceededError (nothing signed)
  1c. budgetAttributes (opt.) ──► rejects with BudgetAttributeDeniedError
  1d. RPC auth-entry check    ──► asserts transfer(token, from, to, amount) [V-1]
  │
  ▼  createSessionKeySigner signs V1 auth entry with:
     Vec[Map{ Ed25519(pk) -> sig, Policy(p1) -> Policy, Policy(p2) -> Policy }]
  │
  ▼
Layer 2 — On-chain authorization (in wallet `__check_auth`, during facilitator re-simulation)
  2a. Signer & signature map  ──► key active & not expired? token in SignerLimits?
                                  every required Policy(p) present in map?
                                  (missing policy -> Error(Contract, #110), NO policy__ call)
  2b. Policy 1 (e.g. spending-limit) ──► validates token + cumulative window spend
  2c. Policy 2 (e.g. verified-only)  ──► checks AttestationRegistry provenance
  ... (ALL listed policies must co-sign — logical AND)
  │
  ▼  All policies pass -> facilitator settles on-chain -> 200 OK + X402Settlement
```

| Layer | Where it runs | Checks | Error on rejection | Bypassable by compromised agent? |
| --- | --- | --- | --- | --- |
| **Layer 1a: `allowedAssets`** | Agent process, pre-sign | Requested token is in `allowedAssets` | `DisallowedAssetError` | Yes |
| **Layer 1b: `maxAmount`** | Agent process, pre-sign | Single-request `amount <= maxAmount` | `MaxAmountExceededError` | Yes |
| **Layer 2a: `SignerLimits` & map check** | Wallet `__check_auth` (re-simulation & chain) | Key active/unexpired, token granted, all required `SignerKey::Policy` entries present | `PaymentRejectedError` (`Error(Contract, #110)`, no `policy__` line) | **No** — enforced by consensus |
| **Layer 2b..N: Stacked policies** | Policy contracts via `__check_auth` (re-simulation & chain) | Every policy attached to `(key, token)` must co-sign (`policy__`) | `PaymentRejectedError` (`Error(Contract, #110)` wrapping `policy__` trap) | **No** — enforced by consensus |

> ⚠️ **`maxAmount` is a per-request sanity check; stacked policies are the real
> boundary.** A buggy or compromised agent can raise `maxAmount` or omit
> `allowedAssets`. It cannot remove a policy from its own `SignerLimits`, and it
> cannot make the chain skip any policy in the list.

## Why every policy must appear in both places

1. **At mint time (`wallet.agents.mint`)**: `grants[].policies` tells the wallet
   contract which policy contracts **must** co-sign transfers made by this key
   for that token.
2. **At sign time (`createSessionKeySigner`)**: `policies` tells the signer to
   include a `SignerKey::Policy(addr) -> Signature::Policy` entry for each
   required policy in the V1 signature map (sorted by raw address bytes after
   `Ed25519`).

Omitting even one required policy from `createSessionKeySigner({ policies })`
does **not** skip that policy. `__check_auth` rejects the incomplete signature
map outright with `Error(Contract, #110)` before invoking **any** policy
contract.

## Concrete worked example: `maxAmount` + spending-limit + verified-only

Suppose you mint one agent key for USDC (`7` decimals, where `10_000_000n` =
`1.0` USDC) with two stacked on-chain co-signing policies and run the agent with
a tighter per-request `maxAmount`:

- **Client-side guard (`maxAmount`)**: `2_000_000n` (`0.20` USDC per request)
- **On-chain Policy 1 (`spendingLimitId`)**: `100_000_000n` (`10.00` USDC) per
  24-hour fixed tumbling window, scoped to `usdcSac`
- **On-chain Policy 2 (`verifiedOnlyId`)**: requires the target contract to hold
  a valid, unexpired entry in the on-chain `AttestationRegistry`

### Mint the key with both policies and construct the signer

```ts
import { Keypair } from "@stellar/stellar-sdk";
import { createVellarWallet, createSessionKeySigner } from "vellar-sdk";

const agentKey = Keypair.random();

// 1. Admin wallet mints the key with BOTH policies on the same token grant.
await adminWallet.agents.mint({
  publicKey: agentKey.publicKey(),
  grants: [
    {
      token: usdcSac,
      policies: [spendingLimitId, verifiedOnlyId],
    },
  ],
  expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
});

// 2. The agent signer MUST pass the exact same policy list as co-signers.
const signer = createSessionKeySigner({
  address: walletContractId,
  secretKey: agentKey.secret(),
  policies: [spendingLimitId, verifiedOnlyId],
});

// 3. The agent pays with a per-request client-side guard of 0.20 USDC.
const agentWallet = createVellarWallet({
  network: "testnet",
  appName: "Autonomous Agent",
  kit,
  sac,
  backend,
  isValidAddress,
  x402: {
    signer,
    simulationSourceAccount,
    rpcUrl: "https://soroban-testnet.stellar.org",
  },
});

const result = await agentWallet.x402.fetch("https://api.example.com/paid", {
  maxAmount: 2_000_000n, // Layer 1: 0.20 USDC per request
  allowedAssets: [usdcSac],
});
```

### Tracing hypothetical payment attempts across every layer

| Scenario | Payment attempted | Layer 1 (`maxAmount` = `0.20` USDC) | Layer 2a (`SignerLimits` & map) | Layer 2b (spending-limit `10` USDC / 24h) | Layer 2c (verified-only) | Outcome & error |
| --- | --- | --- | --- | --- | --- | --- |
| **1. Happy path** | `0.10` USDC (`1_000_000n`) to verified contract; `3.00` USDC spent so far | Pass (`0.10 <= 0.20`) | Pass (active key, USDC granted, both policies in map) | Pass (`3.10 <= 10.00`) | Pass (attested) | **Settles** — `paid: true`, `X402Settlement` hash returned |
| **2. Over `maxAmount`** | `0.50` USDC (`5_000_000n`) to verified contract; `0.00` USDC spent so far | **Reject** (`0.50 > 0.20`) | Not reached | Not reached | Not reached | **`MaxAmountExceededError`** — nothing signed, 1 HTTP call |
| **3. Over spending-limit (passes `maxAmount`)** | `0.10` USDC (`1_000_000n`) to verified contract; `9.95` USDC already spent in current window | Pass (`0.10 <= 0.20`) | Pass | **Reject** (`10.05 > 10.00`) | Short-circuited / fails auth | **`PaymentRejectedError`** at re-simulation (`policy__` trap in spending-limit); nothing settles |
| **4. Compromised client bypasses `maxAmount`** | Compromised agent raises `maxAmount` to `20.00` USDC and requests `15.00` USDC to verified contract | Bypassed by attacker | Pass | **Reject** (`15.00 > 10.00`) | Short-circuited / fails auth | **`PaymentRejectedError`** at re-simulation; chain still enforces the `10` USDC cap |
| **5. Unverified contract (within cap)** | `0.10` USDC (`1_000_000n`) to an unattested or revoked contract; `0.00` USDC spent | Pass (`0.10 <= 0.20`) | Pass | Pass (`0.10 <= 10.00`) | **Reject** (not attested) | **`PaymentRejectedError`** at re-simulation (`policy__` trap in verified-only); nothing settles |
| **6. Missing co-signer in signer config** | `0.10` USDC (`1_000_000n`) to verified contract, but `createSessionKeySigner` only passed `[spendingLimitId]` | Pass (`0.10 <= 0.20`) | **Reject** (missing `Policy(verifiedOnlyId)` entry) | Never invoked | Never invoked | **`PaymentRejectedError`** (`Error(Contract, #110)` with **no** `policy__` line); nothing settles |
| **7. Non-granted token (when `allowedAssets` omitted)** | `0.10` units of a different token not in `grants` | Pass (`0.10 <= 0.20`) | **Reject** (token not in `SignerLimits`) | Never invoked | Never invoked | **`PaymentRejectedError`** at re-simulation (wrong token); nothing settles |

Notice why scenarios **3** and **5** both fail **before settlement**: the
facilitator verifies every payment by **re-simulation**, which executes
`__check_auth` and every attached policy contract against current chain state
before submitting anything on-ledger. See
[Re-simulation, not signature validation](../x402.md#re-simulation-not-signature-validation).

## Reading diagnostics when multiple policies are stacked

Because the wallet contract wraps every authorization failure in
`Error(Contract, #110)`, inspect the nested diagnostic frames to tell **which**
on-chain check failed:

```text
# Missing co-signer or non-granted token (Layer 2a): no policy__ frame
Error(Contract, #110)
  [wallet] authorization rejected (missing required policy co-signer or token not granted)

# Spending-limit refused (Layer 2b): policy__ names the spending-limit contract
Error(Contract, #110)
  [wallet] contract try_call failed: policy__(<transfer args>) -> <spendingLimitId>
  [policy] VM call trapped with HostError: Error(Contract, #1)

# Verified-only refused (Layer 2c): policy__ names the verified-only contract
Error(Contract, #110)
  [wallet] contract try_call failed: policy__(<transfer args>) -> <verifiedOnlyId>
  [policy] VM call trapped with HostError: contract not attested in AttestationRegistry
```

## Boundaries and honesty

Even with `maxAmount` and both policies stacked, keep three boundaries in mind:

- **Fixed tumbling window (2× boundary):** the spending-limit window resets to
  zero at each period boundary rather than sliding, so bursts straddling a
  boundary can spend up to `2×` the window cap in a short span.
- **Recipient redirection within cap (V-1):** the spending-limit policy validates
  only the token and the amount, not the `to` address. The SDK's pre-sign
  `assertAuthEntryInvocation` check protects against a hostile RPC swapping the
  recipient, and the verified-only policy constrains contract provenance, not
  payee identity.
- **Verified is not audited:** `AttestationRegistry` verifies reproducible source
  provenance, not that a contract is bug-free or honest.

## When it fails

| Symptom | Rejecting layer | Fix |
| --- | --- | --- |
| `MaxAmountExceededError` with zero signing calls | Layer 1 (`maxAmount`) | Raise `maxAmount` if the resource's price is expected, or pick a cheaper resource |
| `DisallowedAssetError` with zero signing calls | Layer 1 (`allowedAssets`) | Add the asset to `allowedAssets` (only if the key also has a grant for it) |
| `PaymentRejectedError` with `#110` and **no** `policy__` line | Layer 2a (`SignerLimits` / signature map) | Confirm `createSessionKeySigner({ policies })` lists every policy in the key's grant for that token, and confirm the token itself is granted |
| `PaymentRejectedError` with `policy__` naming the spending-limit contract | Layer 2b (spending-limit policy) | Wait for the current tumbling window to reset, or mint a new key with a higher-cap policy |
| `PaymentRejectedError` with `policy__` naming the verified-only contract | Layer 2c (verified-only policy) | Confirm the target contract has an active, unexpired attestation in `AttestationRegistry` |

## Next steps

- [Spend Controls](./spend-controls.md) — `maxAmount` vs the spending-limit policy
- [Spending Policies](../architecture/spending-policies.md) — how `__check_auth` executes policies
- [Agent Keys](../agent-tooling/agent-keys.md) — minting and revoking policy-bounded keys
- [End-to-End Agent Payment Flow](../agent-tooling/agent-payment-end-to-end.md) — complete worked example from `mint` to settled x402 payment
