# Zero-Downtime Agent Key Rotation

> Rotate the ed25519 session key driving a long-running x402 payment loop
> (such as the MCP payer or a continuous worker) by overlapping the replacement
> key with the original: **mint → verify → swap → drain → revoke**.

An autonomous agent running continuously will eventually need its session key
rotated — because `expiresAt` is approaching, as part of scheduled key hygiene,
or when rotating credentials across a deployment. Because a Vellar smart wallet
can hold multiple active ed25519 signers at the same time, you can rotate keys
with **zero dropped payments** and without restarting the payment loop.

## The ordering rule: never revoke first

```text
WRONG (revoke-first) — creates an outage window with ZERO valid signers:
  revoke(oldKey) ──► [OUTAGE: every x402.fetch fails with PaymentRejectedError] ──► mint(newKey)

RIGHT (overlap) — at least one valid signer is active at every instant:
  active: [oldKey]
    │
    ├─ 1. mint(newKey)          ──► active: [oldKey, newKey]   (loop still pays with oldKey)
    ├─ 2. build + verify newKey ──► confirm newKey is on-chain & signing cleanly
    ├─ 3. swap signer in loop   ──► new loop ticks sign with newKey
    ├─ 4. drain in-flight calls ──► any call already signing with oldKey finishes cleanly
    └─ 5. revoke(oldKey)        ──► active: [newKey]           (oldKey is permanently killed)
```

> ⚠️ **Never revoke the original key before the replacement is confirmed minted
> and working.** `wallet.agents.revoke()` takes effect immediately on-chain
> (the very next `wallet.x402.fetch` using the revoked key fails at facilitator
> re-simulation with `PaymentRejectedError`). If you revoke before the
> replacement key is confirmed minted and active in the loop, you open a window
> with no valid signer at all — and if the subsequent `mint()` fails or is
> cancelled, the loop stays down until an operator intervenes.

## Budget continuity across rotation

A spending-limit policy contract is attached to the **smart wallet**, not to an
individual ed25519 key. When you mint the replacement key pointing at the same
`spendingLimitId`:

- Cumulative spend in the current tumbling window **carries over** — rotating a
  key does not reset the agent's budget.
- Every stacked policy attached to the original key (such as a verified-only
  policy) must be included in both the replacement's `grants` and the
  replacement `createSessionKeySigner({ policies })`.

## Worked example: rotating inside a running payment loop

### 1. Wrap the signer behind a swappable `SmartAccountX402Signer`

`createVellarWallet` (and `createX402Client`) calls `signer.signAuthEntry()` on
every 402 payment. Placing a thin rotatable proxy behind `x402.signer` lets the
loop swap keys atomically without recreating the wallet or stopping in-flight
requests:

```ts
import type { SmartAccountX402Signer } from "vellar-sdk";

export interface RotatableSigner extends SmartAccountX402Signer {
  swap(next: SmartAccountX402Signer): void;
  current(): SmartAccountX402Signer;
  waitForDrain(): Promise<void>;
}

export function createRotatableSigner(initial: SmartAccountX402Signer): RotatableSigner {
  let active = initial;
  let inFlight = 0;
  let drainResolvers: Array<() => void> = [];

  return {
    get address() {
      return active.address;
    },
    current() {
      return active;
    },
    swap(next) {
      if (next.address !== active.address) {
        throw new Error(
          `Replacement signer address ${next.address} does not match wallet ${active.address}`,
        );
      }
      active = next;
    },
    waitForDrain() {
      if (inFlight === 0) return Promise.resolve();
      return new Promise<void>((resolve) => drainResolvers.push(resolve));
    },
    async signAuthEntry(entryXdr, opts) {
      // Snapshot the active delegate so an in-flight call finishes on the same
      // signer even if swap() runs concurrently.
      const delegate = active;
      inFlight += 1;
      try {
        return await delegate.signAuthEntry(entryXdr, opts);
      } finally {
        inFlight -= 1;
        if (inFlight === 0 && drainResolvers.length > 0) {
          const pending = drainResolvers;
          drainResolvers = [];
          for (const resolve of pending) resolve();
        }
      }
    },
  };
}
```

### 2. Mint, verify, swap, drain, then revoke

```ts
import { Keypair } from "@stellar/stellar-sdk";
import { createSessionKeySigner, type AgentPolicyGrant } from "vellar-sdk";

async function rotateKeyWithoutDowntime(opts: {
  adminWallet: VellarWallet;
  rotatableSigner: RotatableSigner;
  oldPublicKey: string;
  grants: AgentPolicyGrant[];
  policies: readonly string[];
  expiresAt: Date;
  verifyReplacement: (signer: SmartAccountX402Signer) => Promise<void>;
}) {
  // 1. Generate the replacement keypair. Only the public key goes on-chain.
  const nextKey = Keypair.random();

  // 2. Mint the replacement key WHILE the original key is still active.
  //    If this fails (passkey cancelled, RPC error), abort — the loop never noticed.
  const minted = await opts.adminWallet.agents.mint({
    publicKey: nextKey.publicKey(),
    grants: opts.grants,
    expiresAt: opts.expiresAt,
    store: "persistent",
  });

  // 3. Build the replacement signer carrying the same policy co-signers.
  const replacementSigner = createSessionKeySigner({
    address: opts.rotatableSigner.address,
    secretKey: nextKey.secret(),
    policies: opts.policies,
  });

  // 4. Confirm the replacement signer actually works BEFORE touching the old key.
  //    If verification throws, the old key stays active and unrevoked.
  await opts.verifyReplacement(replacementSigner);

  // 5. Atomically switch new payments to the replacement key, then let any
  //    in-flight signing call using the old key finish.
  opts.rotatableSigner.swap(replacementSigner);
  await opts.rotatableSigner.waitForDrain();

  // 6. Now — and only now — revoke the original key on-chain.
  const revoked = await opts.adminWallet.agents.revoke(opts.oldPublicKey);

  return {
    minted,
    revoked,
    nextPublicKey: nextKey.publicKey(),
    nextSecretKey: nextKey.secret(),
  };
}
```

### 3. Keep the payment loop completely unchanged

The long-running loop only ever calls `agentWallet.x402.fetch(...)`. Payments
started before step 5 sign with `oldKey` and settle cleanly (because `oldKey` is
not revoked until step 6). Payments started after step 5 sign with `nextKey` and
settle cleanly (because `nextKey` was already minted and verified in steps 2–4).

## Failure and rollback behavior

| Failure point | State of original key | State of payment loop | Recovery action |
| --- | --- | --- | --- |
| **Step 2 (`mint` fails)** | Still active, untouched | **Running, zero downtime** | Fix error (or retry passkey prompt) and re-run rotation |
| **Step 4 (`verifyReplacement` fails)** | Still active, untouched | **Running, zero downtime** | Do not swap or revoke `oldKey`; inspect failure and optionally revoke the unused `nextKey` |
| **Step 5 (`swap` address mismatch)** | Still active, untouched | **Running, zero downtime** | Construct replacement signer with the matching wallet `C...` address |
| **Step 6 (`revoke` fails after swap)** | Still on-chain until retried, no longer used by loop | **Running on replacement key, zero downtime** | Alert and retry `adminWallet.agents.revoke(oldPublicKey)`; the old key's `expiresAt` acts as an automatic backstop |

## Routine rotation vs. emergency compromise

Use the overlap protocol above for **routine rotation** (approaching expiry,
scheduled hygiene, credential refresh), where zero downtime is the priority.

If you suspect an agent key has been **actively compromised or exfiltrated**,
invert the priority:

1. **Revoke the compromised key immediately** (`wallet.agents.revoke(compromisedPublicKey)`)
   to stop unauthorized spending right now — accepting a brief pause in the
   loop.
2. Investigate how the key leaked before provisioning a replacement.
3. Mint a fresh key with tightened `grants` / `expiresAt` and resume the loop.

## Runnable contrib example

A complete, runnable TypeScript implementation (`createRotatableSigner`,
`rotateAgentKey`, and `runContinuousPaymentLoop`) plus unit tests covering zero
downtime, strict ordering, rollback on every failure mode, and the revoke-first
outage anti-pattern lives in:

- `contrib/vellar-sdk-1050-1051-1053-1056/key-rotation-loop-example.ts`
- `contrib/vellar-sdk-1050-1051-1053-1056/key-rotation-loop-example.test.ts`

## Next steps

- [Agent Keys](./agent-keys.md) — minting, `expiresAt`, and revoking keys
- [End-to-End Agent Payment Flow](./agent-payment-end-to-end.md) — complete sequence from `mint` to settled payment
- [Layered Spend Controls](../buyers/layered-policy-guards.md) — combining `maxAmount` with stacked co-signing policies
- [MCP Payer](./mcp-payer.md) — running a continuous agent payer server
