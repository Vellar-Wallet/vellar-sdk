// Example: configure a combined budget policy — maxAmount AND allowedAssets
// together — on an X402PayOptions object, then attempt two payments that each
// violate exactly one half of the policy. Demonstrates `selectRequirements`
// (src/x402-guards.ts), the pure decision layer `wallet.x402.fetch` uses
// internally, so the rejection reasons can be shown without a live network
// round trip.
//
// Run with: npx tsx combined-budget-policy.ts

import { selectRequirements } from "../../src/x402-guards";
import type { PaymentRequired, X402PayOptions } from "../../src/x402-types";

const USDC = "CUSDC0000000000000000000000000000000000000000000000000";
const XLM = "CNATIVE0000000000000000000000000000000000000000000000";
const CAIP2_TESTNET = "stellar:testnet";

/** A combined budget policy: a hard per-payment ceiling plus an asset allowlist. */
export function combinedBudgetPolicy(maxAmount: bigint, allowedAssets: string[]): X402PayOptions {
  return { maxAmount, allowedAssets };
}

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

async function main() {
  const policy = combinedBudgetPolicy(10_000_000n, [USDC]);

  console.log("Policy: maxAmount =", policy.maxAmount, "allowedAssets =", policy.allowedAssets);

  // Within policy: USDC, under the ceiling.
  const ok = selectRequirements(challengeFor(USDC, "5000000"), policy, CAIP2_TESTNET);
  console.log("Within policy: accepted", ok.asset, ok.amount);

  // maxAmount rejection: USDC, but over the ceiling.
  try {
    selectRequirements(challengeFor(USDC, "20000000"), policy, CAIP2_TESTNET);
  } catch (err) {
    console.log("maxAmount rejection:", (err as Error).message);
  }

  // allowedAssets rejection: XLM is not in the allowlist, regardless of amount.
  try {
    selectRequirements(challengeFor(XLM, "1"), policy, CAIP2_TESTNET);
  } catch (err) {
    console.log("allowedAssets rejection:", (err as Error).message);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
