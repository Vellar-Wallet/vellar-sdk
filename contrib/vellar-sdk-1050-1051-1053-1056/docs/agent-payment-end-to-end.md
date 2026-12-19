# End-to-End Agent Payment Flow

> One complete sequence connecting policy-bounded agent key minting
> (`wallet.agents.mint`), session-key signer construction
> (`createSessionKeySigner`), and a settled x402 payment (`wallet.x402.fetch`).

[Agent Keys](./agent-keys.md) covers minting and revoking scoped keys, and
[x402 Agentic Payments](../x402.md) covers the HTTP 402 payment loop. This page
walks through the entire sequence from start to finish in one place, showing
exact SDK inputs and outputs at every handoff.

## Overview of the four steps

```text
1. Define grant   ──► AgentPolicyGrant: { token: usdcSac, policies: [spendingLimitId] }
2. Mint agent key ──► adminWallet.agents.mint({ publicKey, grants, expiresAt })
                      (ONE passkey prompt — adds key + SignerLimits on-chain)
3. Build signer   ──► createSessionKeySigner({ address, secretKey, policies })
                      (runs headlessly in the agent process — no passkey)
4. Pay via x402   ──► agentWallet.x402.fetch(url, { maxAmount, allowedAssets })
                      (402 -> simulate -> V1 sign -> facilitator re-simulate -> settle)
```

## Prerequisites

- **`vellar-sdk` >= 0.5.0** (`wallet.agents` and `wallet.x402`).
- **A deployed spending-limit policy** attached to the wallet (`spendingLimitId`,
  a `C...` contract ID). See [Policies](./policies.md).
- **An `agentKeys` runtime** wired into the admin wallet (passkey-signed). See
  [Agent Keys](./agent-keys.md#1-configure-agentkeys).
- **A separate funded classic `G...` account** for `simulationSourceAccount`
  (used only to simulate; never signs and is never charged).

## Complete worked example

### Step 1 — Define the spending-limit policy grant

Every grant binds one SEP-41 token contract (`C...`) to one or more on-chain
policy contracts (`C...`) that must **all** co-sign transfers of that token.
Empty `policies` arrays are rejected at mint time with `InvalidAgentInputError`.

```ts
import type { AgentPolicyGrant } from "vellar-sdk";

// Circle testnet USDC Stellar Asset Contract (7 decimals: 10_000_000n = 1 USDC)
const usdcSac = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

const grants: AgentPolicyGrant[] = [
  {
    token: usdcSac,
    policies: [spendingLimitId], // every policy listed here must co-sign
  },
];
```

### Step 2 — Generate the keypair and mint with `wallet.agents.mint`

Generate the ed25519 keypair in your host or provisioning script. Only the
**public key** (`G...`) goes to `wallet.agents.mint`; the SDK never sees or
stores the secret key.

```ts
import { Keypair } from "@stellar/stellar-sdk";

const agentKey = Keypair.random();

// Admin session (connected via passkey): adds the agent key on-chain with its
// SignerLimits. This is the only passkey prompt in the entire flow.
const minted = await adminWallet.agents.mint({
  publicKey: agentKey.publicKey(),
  grants,
  expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7-day expiry
  store: "persistent",
});

console.log("minted agent key:", minted.publicKey, "tx:", minted.hash);
console.log("expires at:", minted.expiresAt);
```

Store `agentKey.secret()` in the agent's secret manager and hand the agent:
1. `agentKey.secret()` (`S...`)
2. The smart wallet's contract address (`walletContractId`, `C...`)
3. The policy contract ID(s) attached to the grant (`[spendingLimitId]`)

### Step 3 — Construct `createSessionKeySigner` from the minted key

Inside the autonomous agent process, build the headless V1 auth-entry signer
with `createSessionKeySigner`. Pass the **same `policies` array** from Step 1
so the signer emits `SignerKey::Policy(spendingLimitId) -> Signature::Policy`
alongside its `Ed25519` signature.

```ts
import { createSessionKeySigner } from "vellar-sdk";

const signer = createSessionKeySigner({
  address: walletContractId, // the wallet's C... address
  secretKey: agentKey.secret(), // the minted agent key's S... secret
  policies: [spendingLimitId], // REQUIRED for policy-governed keys
});
```

> ⚠️ **Always pass `policies` on a policy-governed signer.** Omitting it does
> not bypass the policy — the wallet's `__check_auth` rejects the incomplete
> signature map with `Error(Contract, #110)` before the policy is ever
> consulted. And note that `simulationSourceAccount` belongs on the `x402`
> config in Step 4, not on `createSessionKeySigner`.

### Step 4 — Make and inspect a settled payment with `wallet.x402.fetch`

Wire `signer`, `simulationSourceAccount`, and `rpcUrl` into
`createVellarWallet` (or `createX402Client` if you do not need a full wallet
handle), then fetch the paid resource:

```ts
import { createVellarWallet } from "vellar-sdk";

const agentWallet = createVellarWallet({
  network: "testnet",
  appName: "Autonomous Agent",
  kit,
  sac,
  backend,
  isValidAddress,
  x402: {
    signer,
    simulationSourceAccount, // funded G... account, distinct from the wallet
    rpcUrl: "https://soroban-testnet.stellar.org",
  },
});

const { response, paid, settlement } = await agentWallet.x402.fetch(
  "https://api.example.com/paid-report",
  {
    maxAmount: 2_000_000n, // client-side per-request ceiling (0.20 USDC)
    allowedAssets: [usdcSac], // defense-in-depth token filter
  },
);

if (paid && settlement) {
  console.log("settled tx hash:", settlement.transaction);
  console.log("payer:", settlement.payer, "amount:", settlement.amount.toString());
}

const payload = await response.json();
```

What happens inside `wallet.x402.fetch`:

1. **Probe**: sends the unpaid request and receives HTTP `402` +
   `PAYMENT-REQUIRED`.
2. **Client-side guards**: verifies scheme/network, `areFeesSponsored: true`,
   `allowedAssets`, and `amount <= maxAmount`.
3. **Simulate & validate (V-1)**: builds the SEP-41 `transfer` against Soroban
   RPC and runs `assertAuthEntryInvocation` so a hostile RPC cannot redirect
   the payment.
4. **Sign**: calls `signer.signAuthEntry`, producing a V1
   `sorobanCredentialsAddress` entry with `Ed25519` + `Policy` co-signers.
5. **Re-simulate & settle**: retries the request with `PAYMENT-SIGNATURE`. The
   facilitator re-simulates `__check_auth` (enforcing the spending-limit policy
   and token scope), then submits on-chain and returns `200 OK` +
   `PAYMENT-RESPONSE` (`X402Settlement`).

## Runnable contrib example

A self-contained, runnable TypeScript implementation of this exact flow against
mocked dependencies (plus unit tests covering the happy path and failure modes)
lives in:

- `contrib/vellar-sdk-1050-1051-1053-1056/mint-to-settled-x402-example.ts`
- `contrib/vellar-sdk-1050-1051-1053-1056/mint-to-settled-x402-example.test.ts`

## When it fails

| Step | Error | Cause & fix |
| --- | --- | --- |
| Step 2 (`mint`) | `AgentsNotConfiguredError` | `agentKeys` runtime was omitted from `createVellarWallet` |
| Step 2 (`mint`) | `InvalidAgentInputError` | Invalid `G...` public key, invalid `C...` token/policy ID, past `expiresAt`, or empty `policies: []` |
| Step 3 (signer) | `Error("policy address must be a contract")` | A non-`C...` string was passed in `policies` |
| Step 4 (`fetch`) | `MaxAmountExceededError` | Server asked for more than `maxAmount`; nothing was signed |
| Step 4 (`fetch`) | `DisallowedAssetError` | Server asked for a token not in `allowedAssets`; nothing was signed |
| Step 4 (`fetch`) | `PaymentRejectedError` | Facilitator re-simulation rejected the payment (over policy cap, wrong token, revoked key, or missing `policies` co-signer); nothing settled |

## Next steps

- [Agent Keys](./agent-keys.md) — configuring `agentKeys` and revoking keys
- [x402 Agentic Payments](../x402.md) — re-simulation model, fee ceilings, and error reference
- [Layered Spend Controls](../buyers/layered-policy-guards.md) — combining `maxAmount` with multiple co-signing policies
- [Zero-Downtime Agent Key Rotation](./agent-key-rotation.md) — rotating a key inside a long-running payment loop
