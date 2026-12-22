# Ledger-window reset timing, friendbot command, and MCP payer session vs on-chain window (#1072, #1073, #1078, #1079)

| Issue | What | Files |
|---|---|---|
| #1072 | `vellar ledger-window` reports the remaining budget and the time until the next tumbling reset | `tumbling-window.ts`, `ledger-window.ts`, `ledger-window.test.ts` |
| #1073 | `vellar friendbot [address]` funds a testnet account, generates one if no address is given, and refuses mainnet | `friendbot.ts`, `friendbot.test.ts` |
| #1078 | A test that the MCP payer surfaces an on-chain tumbling-window rejection when its own ledger is more optimistic | `session-vs-onchain.test.ts` |
| #1079 | A doc page on how the MCP payer session ceiling relates to the on-chain cap, with a worked example | `mcp-payer-session-vs-onchain.md` |

Changes outside `contrib/` are in `proposed/` as patches. Both were applied and
tested against `dev` at `7ee9c95`:

- `proposed/cli-ledger-window-friendbot.patch` adds both commands under
  `packages/cli/src/commands/`, registers them in `bin.ts`, exports them from
  `index.ts`, and documents them in `packages/cli/README.md` (#1072, #1073).
- `proposed/mcp-payer-ledger-docs.patch` documents in `src/ledger.ts` that the
  ledger is not an on-chain budget oracle (#1078). It also adds the
  session-vs-on-chain section to `packages/mcp-x402-payer/README.md`, linked to
  the doc page here (#1079).

## Notes

- **Neither command existed before.** The issues refer to a ledger-window
  command and a tumbling-window estimate helper "from this batch", but neither
  is on `dev`. `tumbling-window.ts` is that helper. It follows the documented
  policy behaviour: a fixed window that resets to zero once it elapses, with the
  next window starting at the next spend. `ledger-window` is built on it.
- **Nothing is read from the chain.** `ledger-window` uses only the cap, window
  and spend the operator supplies, and it labels its output as an estimate.
- **Time until reset at the boundary.** One millisecond before a reset it reports
  `1ms`. At the reset it reports the full window, because the old spend no
  longer counts and the next spend opens a new window.
- **Friendbot errors** follow `contrib/examples/faucet-helper`: a named error
  carrying Friendbot's `detail`. A 429 gets `FriendbotRateLimitedError`, with
  `Retry-After` when Friendbot sends one.
- **Generated keys.** `vellar friendbot` with no address prints the new secret
  once, because the key exists nowhere else. It is testnet only and never saved.
- **#1078 uses the real payer.** The test drives `createPayer` against a
  simulated facilitator whose re-simulation runs a tumbling-window policy model.
  It covers the happy path, the worked example (session ceiling passes,
  `Error(Contract, #110)` on-chain), a restarted payer, the reverse case where the
  chain has room and the session ceiling refuses, and a reset that lets a
  refused payment settle.
- **The three-layer enforcement page** that #1078 and #1079 say to cross-link is
  not on `dev`. `mcp-payer-session-vs-onchain.md` therefore sets out all four
  layers itself. Once that page lands, it should link here.

## Run

```bash
npx vitest run contrib/vellar-sdk-1072-1073-1078-1079
```

53 tests. With both patches applied, `npx vitest run packages/cli packages/mcp-x402-payer`
passes (354 tests), and `tsc -p packages/cli` shows no new errors over the
baseline.
