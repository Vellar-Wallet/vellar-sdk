import { describe, expect, it } from "vitest";
import { selectRequirements } from "../../src/x402-guards";
import { DisallowedAssetError, MaxAmountExceededError } from "../../src/x402-types";
import type { PaymentRequired } from "../../src/x402-types";
import { combinedBudgetPolicy } from "./combined-budget-policy";

const CAIP2_TESTNET = "stellar:testnet";
const USDC = "CUSDC0000000000000000000000000000000000000000000000000";
const XLM = "CNATIVE0000000000000000000000000000000000000000000000";

function challengeFor(asset: string, amount: string): PaymentRequired {
  return {
    x402Version: 1,
    accepts: [
      {
        scheme: "exact",
        network: CAIP2_TESTNET,
        asset,
        amount,
        payTo: "GSELLER0000000000000000000000000000000000000000000000",
        extra: { areFeesSponsored: true },
      },
    ],
  };
}

describe("combinedBudgetPolicy (#1100)", () => {
  it("accepts a payment within both maxAmount and allowedAssets", () => {
    const policy = combinedBudgetPolicy(10_000_000n, [USDC]);
    const result = selectRequirements(challengeFor(USDC, "5000000"), policy, CAIP2_TESTNET);
    expect(result.asset).toBe(USDC);
  });

  it("rejects a payment exceeding maxAmount even for an allowed asset", () => {
    const policy = combinedBudgetPolicy(10_000_000n, [USDC]);
    expect(() => selectRequirements(challengeFor(USDC, "20000000"), policy, CAIP2_TESTNET)).toThrow(
      MaxAmountExceededError,
    );
  });

  it("rejects an asset outside allowedAssets even when under maxAmount", () => {
    const policy = combinedBudgetPolicy(10_000_000n, [USDC]);
    expect(() => selectRequirements(challengeFor(XLM, "1"), policy, CAIP2_TESTNET)).toThrow(
      DisallowedAssetError,
    );
  });

  it("an empty allowedAssets list is NOT the same as unrestricted — it rejects everything", () => {
    // selectRequirements only skips the allowedAssets filter when the option is
    // omitted (undefined); an empty array is still truthy, so it filters down
    // to zero candidates and rejects. Use `allowedAssets: undefined` (or omit
    // the field) for a genuinely unrestricted policy, never `[]`.
    const policy = combinedBudgetPolicy(10_000_000n, []);
    expect(() => selectRequirements(challengeFor(XLM, "1"), policy, CAIP2_TESTNET)).toThrow(
      DisallowedAssetError,
    );
  });
});
