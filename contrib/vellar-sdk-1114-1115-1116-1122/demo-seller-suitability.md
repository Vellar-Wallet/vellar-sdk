# Is the deployed demo seller suitable for my use case? (#1115)

Proposed content for a new doc page or section (see "Integration into Core"
in this folder's README for exactly where this is intended to land, since
`website/` is outside `contrib/` per `CONTRIBUTING.md` rule 3).

---

## What the demo seller is for

`https://vellar-seller-demo.onrender.com` exists so you can try the x402
payment flow against a **real, live seller** without first standing up and
funding your own. It is the fastest path from "I have the SDK installed" to
"I made a real payment that settled on-chain."

## What it is NOT for

- **Not a load target.** It is a single free-tier Render instance. Hammering
  it to benchmark throughput or latency will not produce numbers that
  generalize to a production seller, and may degrade it for other developers
  trying the same quickstart.
- **Not a CI dependency by default.** See "CI usage" below.
- **Not a source of test funds.** It does not dispense testnet USDC; see
  `facilitator.md`'s "Paying the deployed demo seller" section for how to
  acquire testnet USDC yourself before paying it.

## Reliability and limits

- **Cold start.** As a free-tier Render instance, the first request after a
  period of idleness can take up to a minute or more to respond. This is not
  an outage — just wait for the response.
- **No published uptime SLA.** It is a convenience resource, not a production
  dependency. It can go offline, restart, or change its advertised price
  without notice.
- **Price and resource path may change.** `0.1 testnet USDC` for the
  `/quote?topic=...` resource is accurate as of this writing but is not a
  contract — read the live `402` response's `accepts` array rather than
  hardcoding the price in anything beyond a quick manual test.

## CI usage: manual/scheduled only, never on every PR

The demo seller is **appropriate for manual, on-demand testing and for a
scheduled (not per-PR) CI job**, and **not appropriate as a required check on
every pull request**:

- Cold-start latency (up to a minute-plus) would make it an unreliable gate
  for unrelated PRs.
- It is a shared, single instance — every contributor's CI run competing for
  it adds real risk of flakiness unrelated to the PR under test.
- Its availability is outside this repo's control, so a required check
  against it ties the whole repo's merge velocity to a third party's uptime.

This directly informs the gating decision for the opt-in integration test
added elsewhere in this batch
(`contrib/vellar-sdk-1114-1115-1116-1122/demo-seller-e2e.integration.test.ts`):
it is excluded from `npm test`, runs only when explicitly invoked with its
required environment variables set, and is the right shape for a scheduled
job (e.g. a nightly GitHub Actions cron) rather than a required PR check.

## See also

- [`x402.md`](./x402.md) — the agentic x402 payment flow this seller
  exercises.
- [`facilitator.md`](./facilitator.md#paying-the-deployed-demo-seller) —
  the manual two-step testnet USDC acquisition and payment instructions this
  page's CI-usage guidance applies to.
