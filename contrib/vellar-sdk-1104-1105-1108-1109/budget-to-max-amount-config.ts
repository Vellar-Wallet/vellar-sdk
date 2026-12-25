// Example: accept a human-readable budget amount and an asset descriptor,
// use the decimals-aware `maxAmount` helper to produce the correct bigint
// maxAmount, then configure an X402PayOptions object with it — covering both
// the common 7-decimal case and a differently-configured asset.
//
// The decimals-aware helper (issue #981) is not in src/ yet; this reuses the
// existing contrib stand-in from contrib/vellar-sdk-1019-1023-1024-1025/
// rather than duplicating it (see that folder's README for the rounding
// contract this helper commits to).
//
// Run with: npx tsx budget-to-max-amount-config.ts

import { maxAmount } from "../vellar-sdk-1019-1023-1024-1025/max-amount";
import type { X402PayOptions } from "../../src/x402-types";

export interface AssetDescriptor {
  contractId: string;
  decimals: number;
}

/** Builds an X402PayOptions config from a human-readable budget amount and an
 * asset descriptor, using the decimals-aware maxAmount helper so the caller
 * never has to hand-compute base units. */
export function configFromBudget(
  humanBudget: string | number,
  asset: AssetDescriptor,
  allowedAssets?: string[],
): X402PayOptions {
  return {
    maxAmount: maxAmount(humanBudget, asset.decimals),
    ...(allowedAssets ? { allowedAssets } : {}),
  };
}

async function main() {
  const usdc: AssetDescriptor = {
    contractId: "CUSDC0000000000000000000000000000000000000000000000000",
    decimals: 7,
  };
  const gold: AssetDescriptor = {
    contractId: "CGOLD0000000000000000000000000000000000000000000000000",
    decimals: 2,
  };

  console.log("Budget 0.1 USDC (7 decimals):", configFromBudget("0.1", usdc, [usdc.contractId]));
  console.log("Budget 5 GOLD (2 decimals):", configFromBudget("5", gold, [gold.contractId]));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
