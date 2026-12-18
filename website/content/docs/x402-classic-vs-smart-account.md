# Classic Keypair vs Smart Account (x402)

x402 on Stellar can be paid two ways: from a **plain classic `G...`
keypair**, or from a **Vellar smart account** (a `C...` address with an
on-chain spending policy). Same protocol, very different guarantees. This page
is the decision-level comparison — for the step-by-step questions, see
[Choosing a Path](./x402-choosing-a-path.md). For the smart-account flow this
SDK implements, see [x402 Agentic Payments](./x402.md).

## The tradeoffs

| | Classic `G...` keypair | Vellar smart account |
|---|---|---|
| **On-chain budget enforcement** | **None.** The keypair authorizes whatever it signs; nothing on-chain caps cumulative spend. | **Yes.** A spending-limit policy runs inside `__check_auth` and refuses over-budget transfers at verify time. |
| **Auth-entry signature shape** | Simpler — a single auth-entry signature over the payment payload. | Richer — V1 `sorobanCredentialsAddress` credentials in the smart-wallet shape `__check_auth` expects. |
| **Passkey / agent-key infrastructure** | **Absent.** No passkeys, no scoped session keys, no agent keys, no audit hook. Whoever holds the secret pays. | **Built in.** Session keys and passkeys, key expiry, `onSignerAction` auditing — see [Agent Keys](./agent-tooling/agent-keys.md). |
| **Who can spend** | Anyone with the secret. | Only signers the account's policy admits. |
| **Setup** | One funded keypair. | Deploy/configure a smart account, attach a policy, issue a scoped key. |

### Budget enforcement is the line

The classic path has **no on-chain budget enforcement**. `maxAmount`-style
client guards are just checks in your own code — they are not the chain
refusing a payment. If an agent (or a compromised process) holds a classic
secret, it can spend the whole balance on one request. The smart-account path
is the one where "give your agent a budget, not your keys" is enforced by
consensus, not convention — see [Spend Controls](./buyers/spend-controls.md).

### Simpler auth-entry shape, narrower job

The classic path's auth-entry signature shape is simpler precisely because it
does less: no `__check_auth` policy to satisfy, no signer-limits to co-sign.
That makes it a good minimal example of the protocol and a poor fit for
autonomous agents.

### No passkey or agent-key layer

The classic path has no passkey ceremony, no scoped session key, no key
`expiresAt`, and no signer-action audit trail. Those are smart-account
features. If you need any of them, the classic path cannot grow into them.

## This SDK does not implement the classic path

**Intentionally.** `wallet.x402` and the `x402-*` exports in `vellar-sdk` are
the smart-account path only. There is no classic-keypair x402 helper in this
package, and none is planned — a half-finished one would only mislead. Proven,
working classic-keypair code lives in the facilitator repo instead:

- [`examples/buyer-classic.mjs`](https://github.com/Vellar-Wallet/vellar-facilitator/blob/main/examples/buyer-classic.mjs) —
  pays an x402 resource from a plain funded `G...` keypair, no smart account,
  same protocol, simpler auth-entry signature shape.

Don't search `vellar-sdk` source for a classic helper; it is deliberately not
there. See [x402 Agentic Payments](./x402.md) for what this SDK does implement.

## Which one do I want?

Short version — choose the **smart-account** path if you need an on-chain
budget, an autonomous agent, or passkeys. Choose the **classic keypair** path
for a one-off payment from a funded `G...` account where you trust the holder
of the secret entirely. The full walkthrough is
[Choosing a Path](./x402-choosing-a-path.md).
