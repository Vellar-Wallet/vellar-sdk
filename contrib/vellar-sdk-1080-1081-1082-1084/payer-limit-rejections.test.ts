// #1080: the MCP payer surfaces MaxAmountExceededError distinctly from its own
// session-ceiling rejection, and the inverse.
//
// Both limits are configured on every test: the session ceiling through
// VELLAR_X402_ASSETS (the payer's real config field) and maxAmount through the
// x402_pay `max_amount` argument, which the payer hands to the SDK guard
// (vellar-sdk/x402-guards selectRequirements) unchanged.

import { describe, expect, it } from "vitest";
import { MaxAmountExceededError as SdkMaxAmountExceededError } from "vellar-sdk/x402-guards";
import {
  MaxAmountExceededError,
  SessionCeilingExceededError,
} from "../../packages/mcp-x402-payer/src/errors";
import { createSpendLedger } from "../../packages/mcp-x402-payer/src/ledger";
import { createPayer } from "../../packages/mcp-x402-payer/src/payer";
import { createMcpServer } from "../../packages/mcp-x402-payer/src/server";
import type { PaymentSigner } from "../../packages/mcp-x402-payer/src/signer";
import {
  ASSET_A,
  challenge,
  neverCalledSigner,
  requirement,
  response402,
  responsePaid,
  scriptedFetch,
  stubSigner,
  testConfig,
} from "../../packages/mcp-x402-payer/test/helpers";
import { classifyLimitRejection, classifyPayToolText, PAY_FAILURE_PREFIX } from "./payer-limit-rejections";

const URL = "https://res.test/paid";

function setup(opts: { sessionCeiling: bigint; responses: Response[]; signer?: PaymentSigner }) {
  const config = testConfig({ assets: `${ASSET_A}:${opts.sessionCeiling}` });
  const ledger = createSpendLedger(config.ceilings);
  const fetchImpl = scriptedFetch(opts.responses);
  const payer = createPayer({ config, ledger, signer: opts.signer ?? stubSigner(), fetchImpl });
  const server = createMcpServer({ payer, config, ledger });
  const pay = (server as unknown as {
    _registeredTools: Record<string, { handler: (a: unknown, e: unknown) => Promise<unknown> }>;
  })._registeredTools["x402_pay"]!;
  async function callPay(maxAmount: string) {
    const out = (await pay.handler({ resource_url: URL, max_amount: maxAmount }, {})) as {
      content: Array<{ text: string }>;
      isError: boolean;
    };
    return { text: out.content.map((c) => c.text).join("\n"), isError: out.isError };
  }
  return { payer, ledger, fetchImpl, callPay };
}

const priced = (amount: string) => response402(challenge([requirement({ amount })]));

describe("maxAmount is the binding limit (lower than the session ceiling)", () => {
  // ceiling 10_000, maxAmount 1_000, price 5_000: over maxAmount, under the ceiling.
  it("payer.pay throws the SDK's MaxAmountExceededError, not SessionCeilingExceededError", async () => {
    const { payer, ledger } = setup({
      sessionCeiling: 10_000n,
      responses: [priced("5000")],
      signer: neverCalledSigner(),
    });
    const err = await payer.pay(URL, "1000").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(SdkMaxAmountExceededError);
    expect(err).not.toBeInstanceOf(SessionCeilingExceededError);
    // The payer's re-export is the SDK class itself, so either import catches it.
    expect(MaxAmountExceededError).toBe(SdkMaxAmountExceededError);
    expect(err).toMatchObject({ required: 5000n, maxAmount: 1000n, asset: ASSET_A });
    expect(classifyLimitRejection(err)).toMatchObject({ limit: "sdk-max-amount", maxAmount: 1000n });
    expect(ledger.remainingFor(ASSET_A)).toBe(10_000n);
  });

  it("the x402_pay tool output names MaxAmountExceededError and not the session ceiling", async () => {
    const { callPay } = setup({ sessionCeiling: 10_000n, responses: [priced("5000")], signer: neverCalledSigner() });
    const { text, isError } = await callPay("1000");

    expect(isError).toBe(true);
    expect(text.startsWith(`${PAY_FAILURE_PREFIX}MaxAmountExceededError: `)).toBe(true);
    expect(text).not.toContain("SessionCeilingExceededError");
    expect(text).not.toMatch(/session's ceiling/);
    expect(classifyPayToolText(text)).toBe("sdk-max-amount");
  });
});

describe("the session ceiling is the binding limit (lower than maxAmount)", () => {
  // ceiling 500, maxAmount 10_000, price 600: under maxAmount, over the ceiling.
  it("payer.pay throws SessionCeilingExceededError, not MaxAmountExceededError", async () => {
    const { payer, ledger } = setup({ sessionCeiling: 500n, responses: [priced("600")], signer: neverCalledSigner() });
    const err = await payer.pay(URL, "10000").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(SessionCeilingExceededError);
    expect(err).not.toBeInstanceOf(SdkMaxAmountExceededError);
    expect(err).toMatchObject({ attempted: 600n, spent: 0n, ceiling: 500n, asset: ASSET_A });
    expect(classifyLimitRejection(err)).toMatchObject({ limit: "payer-session-ceiling", ceiling: 500n });
    expect(ledger.remainingFor(ASSET_A)).toBe(500n);
  });

  it("the x402_pay tool output names SessionCeilingExceededError and not maxAmount", async () => {
    const { callPay } = setup({ sessionCeiling: 500n, responses: [priced("600")], signer: neverCalledSigner() });
    const { text, isError } = await callPay("10000");

    expect(isError).toBe(true);
    expect(text.startsWith(`${PAY_FAILURE_PREFIX}SessionCeilingExceededError: `)).toBe(true);
    expect(text).not.toContain("MaxAmountExceededError");
    expect(text).not.toContain("maxAmount");
    expect(classifyPayToolText(text)).toBe("payer-session-ceiling");
  });

  it("the ceiling binds cumulatively: a price under both limits is refused once earlier spend uses the ceiling up", async () => {
    // ceiling 1_000, maxAmount 800 every call, price 600: the first fits, the second does not.
    const { callPay, ledger } = setup({
      sessionCeiling: 1_000n,
      responses: [priced("600"), responsePaid("tx-first"), priced("600")],
    });
    expect((await callPay("800")).isError).toBe(false);
    expect(ledger.remainingFor(ASSET_A)).toBe(400n);

    const second = await callPay("800");
    expect(classifyPayToolText(second.text)).toBe("payer-session-ceiling");
    expect(second.text).toContain("600 already spent of 1000");
  });
});

describe("boundaries and precedence", () => {
  it("happy path: a price within both limits is paid and debits the ceiling", async () => {
    const { payer, ledger } = setup({ sessionCeiling: 10_000n, responses: [priced("1000"), responsePaid("tx-ok")] });
    const result = await payer.pay(URL, "1000");
    expect(result.paid).toBe(true);
    expect(ledger.remainingFor(ASSET_A)).toBe(9_000n);
  });

  it("a price exactly at maxAmount and exactly at the ceiling is allowed by both", async () => {
    const { payer } = setup({ sessionCeiling: 1000n, responses: [priced("1000"), responsePaid("tx-edge")] });
    await expect(payer.pay(URL, "1000")).resolves.toMatchObject({ paid: true });
  });

  it("one unit over maxAmount is the SDK's rejection; one unit over the ceiling is the payer's", async () => {
    const overMax = setup({ sessionCeiling: 5000n, responses: [priced("1001")], signer: neverCalledSigner() });
    expect(classifyLimitRejection(await overMax.payer.pay(URL, "1000").catch((e: unknown) => e))?.limit).toBe(
      "sdk-max-amount",
    );
    const overCeiling = setup({ sessionCeiling: 1000n, responses: [priced("1001")], signer: neverCalledSigner() });
    expect(
      classifyLimitRejection(await overCeiling.payer.pay(URL, "5000").catch((e: unknown) => e))?.limit,
    ).toBe("payer-session-ceiling");
  });

  it("when a price breaks BOTH limits, the SDK guard runs first and MaxAmountExceededError is surfaced", async () => {
    const { callPay } = setup({ sessionCeiling: 500n, responses: [priced("5000")], signer: neverCalledSigner() });
    expect(classifyPayToolText((await callPay("1000")).text)).toBe("sdk-max-amount");
  });

  it("neither rejection signs anything or makes a second request", async () => {
    for (const [ceiling, max] of [
      [10_000n, "1000"],
      [500n, "10000"],
    ] as const) {
      const { payer, fetchImpl } = setup({ sessionCeiling: ceiling, responses: [priced("5000")], signer: neverCalledSigner() });
      await expect(payer.pay(URL, max)).rejects.toThrow();
      expect(fetchImpl.requests).toHaveLength(1);
    }
  });

  it("the classifiers return undefined for anything that is neither limit", () => {
    expect(classifyLimitRejection(new Error("boom"))).toBeUndefined();
    expect(classifyLimitRejection("MaxAmountExceededError")).toBeUndefined();
    expect(classifyPayToolText(`${PAY_FAILURE_PREFIX}PaymentRejectedError: over budget`)).toBeUndefined();
    expect(classifyPayToolText("Quote failed: MaxAmountExceededError: x")).toBeUndefined();
    // Wording in a message cannot impersonate a class name.
    expect(classifyPayToolText(`${PAY_FAILURE_PREFIX}SettlementFailedError: MaxAmountExceededError`)).toBeUndefined();
  });
});
