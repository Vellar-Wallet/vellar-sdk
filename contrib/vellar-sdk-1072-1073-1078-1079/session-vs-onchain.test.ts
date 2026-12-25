// The MCP payer's session ledger and the on-chain tumbling spend window must
// never silently disagree about remaining budget (#1078).
//
// The ledger (packages/mcp-x402-payer/src/ledger.ts) is a session-scoped
// accounting tool: in-process, reset on restart, blind to every other spender of
// the same wallet. The spending-limit policy is the chain's tumbling-window cap,
// estimated here with estimateTumblingWindow (./tumbling-window.ts) — the same
// helper behind `vellar ledger-window`. Neither is a proxy for the other. These
// tests drive the real createPayer against a simulated facilitator whose
// re-simulation consults an on-chain window model, and assert the payer surfaces
// the chain's answer rather than its own more optimistic one.
//
// Layering explained in ./mcp-payer-session-vs-onchain.md.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PaymentRejectedError, SessionCeilingExceededError } from "../../packages/mcp-x402-payer/src/errors.js";
import { createSpendLedger, type SpendLedger } from "../../packages/mcp-x402-payer/src/ledger.js";
import { createPayer } from "../../packages/mcp-x402-payer/src/payer.js";
import {
  ASSET_A,
  b64,
  challenge,
  PAYTO,
  requirement,
  responsePaid,
  stubSigner,
  testConfig,
  txHash,
} from "../../packages/mcp-x402-payer/test/helpers.js";
import { computeLedgerWindow } from "./ledger-window.js";
import { estimateTumblingWindow, fitsTumblingWindow } from "./tumbling-window.js";

const URL = "https://res.test/paid";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = Date.parse("2026-12-22T00:00:00.000Z");

// The worked example in mcp-payer-session-vs-onchain.md, in base units (7 decimals).
const SESSION_CEILING = 100_000_000n; // 10 USDC per MCP payer session
const POLICY_CAP = 50_000_000n; // 5 USDC per 24h tumbling window
const SPENT_EARLIER_ONCHAIN = 45_000_000n; // 4.5 USDC, by an earlier session of the same wallet
const PAYMENT = 10_000_000n; // 1 USDC

/** On-chain policy state: one tumbling window per wallet, shared by every session. */
interface ChainWindow {
  cap: bigint;
  windowMs: number;
  windowStartMs?: number;
  spent: bigint;
}

/**
 * A facilitator whose re-simulation runs the wallet's spending-limit policy.
 *
 * Unpaid request -> 402 challenge. Paid request -> the policy check: over the
 * window cap fails `__check_auth` (verify-stage 402, nothing submitted); within
 * it settles and the chain records the spend in the current window.
 */
function chainBackedFetch(chain: ChainWindow, amount: bigint, now: () => number) {
  const requests: Array<{ paid: boolean }> = [];
  const impl = async (_url: string, init?: RequestInit): Promise<Response> => {
    const paid = new Headers(init?.headers).has("PAYMENT-SIGNATURE");
    requests.push({ paid });
    if (!paid) {
      const c = challenge([requirement({ asset: ASSET_A, amount: amount.toString() })]);
      return new Response("{}", { status: 402, headers: { "PAYMENT-REQUIRED": b64(c) } });
    }

    const t = now();
    const input = {
      cap: chain.cap,
      windowMs: chain.windowMs,
      spent: chain.spent,
      nowMs: t,
      ...(chain.windowStartMs !== undefined ? { windowStartMs: chain.windowStartMs } : {}),
    };
    if (!fitsTumblingWindow(input, amount)) {
      const reason = "simulation failed: Error(Contract, #110) policy__ Error(Contract, #1)";
      return new Response(JSON.stringify({ error: "x402_failed", stage: "verify", detail: reason }), {
        status: 402,
        headers: { "PAYMENT-REQUIRED": b64({ x402Version: 2, error: reason, accepts: [] }) },
      });
    }

    const est = estimateTumblingWindow(input);
    if (est.windowEndsAtMs === undefined) {
      chain.windowStartMs = t;
      chain.spent = 0n;
    }
    chain.spent += amount;
    return responsePaid(txHash(`settled-${requests.length}`));
  };
  return Object.assign(impl, { requests });
}

function chainRemaining(chain: ChainWindow, nowMs: number): bigint {
  return estimateTumblingWindow({
    cap: chain.cap,
    windowMs: chain.windowMs,
    spent: chain.spent,
    nowMs,
    ...(chain.windowStartMs !== undefined ? { windowStartMs: chain.windowStartMs } : {}),
  }).remaining;
}

function setup(chain: ChainWindow, opts: { now: () => number; ledger?: SpendLedger; amount?: bigint }) {
  const config = testConfig({ assets: `${ASSET_A}:${SESSION_CEILING}` });
  const ledger = opts.ledger ?? createSpendLedger(config.ceilings);
  const signer = stubSigner(PAYTO);
  const fetchImpl = chainBackedFetch(chain, opts.amount ?? PAYMENT, opts.now);
  const payer = createPayer({ config, ledger, signer, fetchImpl });
  return { payer, ledger, signer, fetchImpl, config };
}

describe("session ledger vs on-chain tumbling window", () => {
  it("happy path: both layers have room, the payment settles, and both are debited once", async () => {
    const chain: ChainWindow = { cap: POLICY_CAP, windowMs: DAY, spent: 0n };
    const now = T0 + HOUR;
    const { payer, ledger } = setup(chain, { now: () => now });

    const result = await payer.pay(URL, PAYMENT.toString());

    expect(result.paid).toBe(true);
    expect(ledger.remainingFor(ASSET_A)).toBe(SESSION_CEILING - PAYMENT);
    expect(chainRemaining(chain, now)).toBe(POLICY_CAP - PAYMENT);
  });

  it("worked example: the session ceiling passes but the on-chain cap rejects, and the payer surfaces the rejection", async () => {
    // An earlier session of the same wallet spent 4.5 USDC on-chain this window.
    // This session's ledger is brand new and knows nothing about it.
    const chain: ChainWindow = { cap: POLICY_CAP, windowMs: DAY, windowStartMs: T0, spent: SPENT_EARLIER_ONCHAIN };
    const now = T0 + 6 * HOUR;
    const { payer, ledger, fetchImpl, signer } = setup(chain, { now: () => now });

    // The ledger's own view is optimistic: 10 USDC of room, and it clears the payment.
    expect(ledger.remainingFor(ASSET_A)).toBe(SESSION_CEILING);
    expect(() => ledger.assertWithinCeiling(ASSET_A, PAYMENT)).not.toThrow();
    // The chain has 0.5 USDC of room.
    expect(chainRemaining(chain, now)).toBe(POLICY_CAP - SPENT_EARLIER_ONCHAIN);

    const err = await payer.pay(URL, PAYMENT.toString()).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect((err as PaymentRejectedError).message).toMatch(/not accepted.*Error\(Contract, #110\)/);
    expect((err as PaymentRejectedError).reason).toMatch(/policy__/);
    // Deterministic verify-stage refusal: signed once, never retried.
    expect(signer.calls).toHaveLength(1);
    expect(fetchImpl.requests.filter((r) => r.paid)).toHaveLength(1);
    // Nothing settled, so neither layer moved.
    expect(ledger.remainingFor(ASSET_A)).toBe(SESSION_CEILING);
    expect(chain.spent).toBe(SPENT_EARLIER_ONCHAIN);
  });

  it("the ledger never reports the on-chain remaining budget, even after a rejection", async () => {
    const chain: ChainWindow = { cap: POLICY_CAP, windowMs: DAY, windowStartMs: T0, spent: SPENT_EARLIER_ONCHAIN };
    const now = T0 + HOUR;
    const { payer, ledger } = setup(chain, { now: () => now });

    await expect(payer.pay(URL, PAYMENT.toString())).rejects.toBeInstanceOf(PaymentRejectedError);

    // What x402_session_budget would report: session figures only.
    const [snap] = ledger.snapshot();
    expect(Object.keys(snap!).sort()).toEqual(["asset", "ceiling", "remaining", "spent"]);
    expect(BigInt(snap!.remaining)).toBe(SESSION_CEILING);
    expect(BigInt(snap!.remaining)).not.toBe(chainRemaining(chain, now));
    expect(BigInt(snap!.remaining)).toBeGreaterThan(chainRemaining(chain, now));
  });

  it("a restarted payer resets its ledger, but the chain still remembers this window's spend", async () => {
    const chain: ChainWindow = { cap: POLICY_CAP, windowMs: DAY, spent: 0n };
    let now = T0 + HOUR;
    const amount = 20_000_000n;

    const first = setup(chain, { now: () => now, amount });
    await first.payer.pay(URL, amount.toString());
    await first.payer.pay(URL, amount.toString());
    expect(chainRemaining(chain, now)).toBe(10_000_000n);

    // Process restart: a fresh ledger with the full session ceiling.
    now += HOUR;
    const second = setup(chain, { now: () => now, amount });
    expect(second.ledger.remainingFor(ASSET_A)).toBe(SESSION_CEILING);

    await expect(second.payer.pay(URL, amount.toString())).rejects.toBeInstanceOf(PaymentRejectedError);
    expect(second.ledger.remainingFor(ASSET_A)).toBe(SESSION_CEILING);
  });

  it("vice versa: the chain has room but the session ceiling refuses before signing", async () => {
    const chain: ChainWindow = { cap: 1_000_000_000n, windowMs: DAY, spent: 0n };
    const now = T0;
    const config = testConfig({ assets: `${ASSET_A}:${SESSION_CEILING}` });
    const ledger = createSpendLedger(config.ceilings);
    ledger.record(ASSET_A, SESSION_CEILING - PAYMENT + 1n);
    const { payer, signer, fetchImpl } = setup(chain, { now: () => now, ledger });

    expect(fitsTumblingWindow({ cap: chain.cap, windowMs: DAY, spent: 0n, nowMs: now }, PAYMENT)).toBe(true);
    await expect(payer.pay(URL, PAYMENT.toString())).rejects.toBeInstanceOf(SessionCeilingExceededError);
    expect(signer.calls).toHaveLength(0);
    expect(fetchImpl.requests.filter((r) => r.paid)).toHaveLength(0);
    expect(chain.spent).toBe(0n);
  });

  it("once the tumbling window resets, the same payment the chain refused settles", async () => {
    const chain: ChainWindow = { cap: POLICY_CAP, windowMs: DAY, windowStartMs: T0, spent: SPENT_EARLIER_ONCHAIN };
    let now = T0 + DAY - 1;
    const { payer, ledger } = setup(chain, { now: () => now });

    await expect(payer.pay(URL, PAYMENT.toString())).rejects.toBeInstanceOf(PaymentRejectedError);

    now = T0 + DAY;
    const result = await payer.pay(URL, PAYMENT.toString());
    expect(result.paid).toBe(true);
    expect(chain.windowStartMs).toBe(T0 + DAY);
    expect(chain.spent).toBe(PAYMENT);
    expect(ledger.remainingFor(ASSET_A)).toBe(SESSION_CEILING - PAYMENT);
  });
});

describe("worked example in mcp-payer-session-vs-onchain.md", () => {
  const doc = readFileSync(new globalThis.URL("./mcp-payer-session-vs-onchain.md", import.meta.url), "utf8");

  it("uses the same figures as the test above", () => {
    for (const n of [SESSION_CEILING, POLICY_CAP, SPENT_EARLIER_ONCHAIN, PAYMENT]) {
      expect(doc).toContain(n.toLocaleString("en-US").replace(/,/g, "_"));
    }
  });

  it("shows the ledger-window output the documented command actually produces", () => {
    const r = computeLedgerWindow({
      cap: POLICY_CAP.toString(),
      window: "24h",
      windowStart: "2026-12-22T00:00:00Z",
      spent: SPENT_EARLIER_ONCHAIN.toString(),
      now: String(T0 + 6 * HOUR),
    });
    expect(doc).toContain(`--cap ${POLICY_CAP} --window 24h`);
    expect(doc).toContain(`--window-start 2026-12-22T00:00:00Z --spent ${SPENT_EARLIER_ONCHAIN}`);
    expect(doc).toContain(`remaining: ${r.remaining}`);
  });

  it("states the non-equivalence in both directions", () => {
    expect(doc).toMatch(/satisfying the session ceiling does not guarantee the on-chain cap/i);
    expect(doc).toMatch(/satisfying the on-chain cap does not guarantee the session ceiling/i);
  });
});
