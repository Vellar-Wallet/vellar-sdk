# Choosing a Path (x402)

A short decision guide for picking between the **Vellar smart-account** x402
flow (this SDK) and the **plain classic `G...` keypair** flow (the facilitator
repo's example). Answer the questions in order and stop at the first **yes**
that routes you. For the full tradeoff table, see
[Classic Keypair vs Smart Account](./x402-classic-vs-smart-account.md).

## The questions

### 1. Do you need a budget enforced on-chain?

If the payer must not be able to spend beyond a cap — even if the client is
buggy or compromised — you need the spending-limit policy inside
`__check_auth`. Only the smart-account path has it.

- **Yes** → **smart-account path.** See
  [Spend Controls](./buyers/spend-controls.md) and
  [x402 Agentic Payments](./x402.md).
- **No** → continue.

### 2. Will an AI agent pay autonomously?

An unattended agent should hold a **scoped session key**, not a raw secret.
The smart-account path attaches a session key with signer limits and a policy;
the classic path has no key scoping at all.

- **Yes** → **smart-account path.** See
  [Agent Keys](./agent-tooling/agent-keys.md).
- **No** → continue.

### 3. Do you need passkeys or signer auditing?

Human-in-the-loop payments (passkey prompt per payment) and an `onSignerAction`
audit trail exist only on the smart-account path.

- **Yes** → **smart-account path.** See
  [x402 Agentic Payments](./x402.md#the-two-signers).
- **No** → continue.

### 4. Is this a one-off payment from a funded `G...` keypair you fully trust?

If you just want to prove the x402 loop works — or pay a demo seller — with a
single classic keypair and no smart account, the classic path is the simplest
possible client.

- **Yes** → **classic-keypair path.** Use
  [`examples/buyer-classic.mjs`](https://github.com/Vellar-Wallet/vellar-facilitator/blob/main/examples/buyer-classic.mjs)
  in the facilitator repo. Remember: **no on-chain budget** — the secret can
  spend everything it holds.
- **No** → default to the **smart-account path** ([x402](./x402.md)); it covers
  every case the classic path covers, with more guarantees.

## Recommendation summary

| Your situation | Path | Where |
|---|---|---|
| On-chain budget must hold | Smart account | [Spend Controls](./buyers/spend-controls.md) |
| Autonomous AI agent pays | Smart account | [Agent Keys](./agent-tooling/agent-keys.md) |
| Passkeys / signer audit needed | Smart account | [x402](./x402.md#the-two-signers) |
| One-off payment, trusted `G...` key, no budget | Classic keypair | [`buyer-classic.mjs`](https://github.com/Vellar-Wallet/vellar-facilitator/blob/main/examples/buyer-classic.mjs) |
| Unsure | Smart account | [x402](./x402.md) |

> **This SDK implements the smart-account path only.** The classic-keypair
> helper is intentionally absent from `vellar-sdk`; the proven example lives in
> the facilitator repo. Details:
> [Classic Keypair vs Smart Account](./x402-classic-vs-smart-account.md).
