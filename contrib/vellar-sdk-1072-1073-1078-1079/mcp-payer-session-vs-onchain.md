# MCP payer session ceiling vs the on-chain spending-limit window

The MCP payer (`vellar-mcp-x402-payer`) keeps its own per-session spend
ceiling. A Vellar smart account can also carry an on-chain spending-limit
policy with a tumbling-window cap. These are two different limits, enforced in
two different places, and neither one tells you the state of the other.

## Where they sit among the enforcement layers

The three layers below already apply to any SDK buyer. The MCP payer adds a
fourth.

| # | Layer | Enforced by | Scope | Refuses |
|---|---|---|---|---|
| 1 | Per-payment `maxAmount` | SDK guards, before signing | One payment | Before anything is signed |
| 2 | Facilitator spend ceiling | The facilitator, per window | Every payment through that facilitator | Before submission |
| 3 | Spending-limit policy | The wallet contract's `__check_auth` | Every spend of one token from one wallet, per tumbling window | During the facilitator's re-simulation |
| 4 | MCP payer session ceiling | `packages/mcp-x402-payer/src/ledger.ts` | One payer process, per asset, until it restarts | Before anything is signed |

Layers 1 and 4 run inside the process the agent talks to. They protect against
mistakes and runaway loops. Layer 3 is the only one the agent cannot get
around, because the chain enforces it. See [Spend controls](../../website/content/docs/buyers/spend-controls.md)
and [Spending policies](../../website/content/docs/architecture/spending-policies.md).

## How the two limits differ

| | Session ceiling (layer 4) | On-chain cap (layer 3) |
|---|---|---|
| Set by | `VELLAR_X402_ASSETS` at startup | The policy attached to the wallet |
| Counts | Confirmed settlements made by this process | Every transfer of the token from the wallet, from any client |
| Resets | When the process restarts | When the tumbling window elapses |
| Window | None. It is a running total for the session | Fixed and tumbling. Up to 2x the cap can move around a reset |
| Knows about the other | No | No |
| Reported by | `x402_session_budget` | Nothing in the payer. Estimate it with `vellar ledger-window` |

## They do not imply each other

**Satisfying the session ceiling does not guarantee the on-chain cap is also
satisfied.** The ledger cannot see spends made by an earlier payer process, by
another agent using the same wallet, or by any other client. A fresh session
reports its full ceiling as remaining even when the wallet's window is nearly
used up.

**Satisfying the on-chain cap does not guarantee the session ceiling is also
satisfied.** After a window resets, the chain has room again, but the session
ceiling has no window. Once a session spends up to its ceiling, it refuses
every further payment until the process restarts.

So `x402_session_budget` reports the session's own accounting. It never reports
what the chain will accept. An agent that reads "remaining: 10 USDC" there has
learned what this session will allow, not what the wallet can spend.

## Worked example: passes the session ceiling, rejected on-chain

Amounts are in base units. USDC on Stellar uses 7 decimals, so `10_000_000` is
1 USDC.

- The payer is started with a session ceiling of `100_000_000` (10 USDC).
- The wallet's spending-limit policy caps spend at `50_000_000` (5 USDC) per 24h
  tumbling window.
- Earlier in the same window, a previous payer process spent `45_000_000`
  (4.5 USDC). It was then restarted.
- The agent now pays `10_000_000` (1 USDC).

| Check | Spent | Limit | After this payment | Result |
|---|---|---|---|---|
| Session ceiling (layer 4) | 0 (fresh process) | `100_000_000` | `10_000_000` | Passes, so the payment is signed |
| On-chain cap (layer 3) | `45_000_000` | `50_000_000` | `55_000_000` | Fails during re-simulation |

The facilitator re-simulates the payment. The policy throws `Error(Contract, #1)`
and the wallet wraps it in `Error(Contract, #110)`. The payer surfaces this as a
`PaymentRejectedError` naming the policy refusal. It does not retry, because the
refusal is deterministic. Nothing was submitted, so neither the chain nor the
session ledger is debited.

To see the on-chain side before paying:

```bash
vellar ledger-window --cap 50000000 --window 24h \
  --window-start 2026-12-22T00:00:00Z --spent 45000000
```

This reports `remaining: 5000000` and the time until the window resets. If the
reset is close, waiting can be a better choice than raising the policy limit.

This example runs as a test in `session-vs-onchain.test.ts`, against the real
`createPayer`.

## What to do with a rejection

| Symptom | Layer | Fix |
|---|---|---|
| `SessionCeilingExceededError` | 4 | Restart the payer with a higher `VELLAR_X402_ASSETS` ceiling, if that is intended. No tool call can raise it |
| `PaymentRejectedError` naming `policy__` | 3 | Wait for the window to reset (`vellar ledger-window`), or raise the policy cap |
| `MaxAmountExceededError` | 1 | The seller asked for more than `max_amount`. Nothing was signed |
