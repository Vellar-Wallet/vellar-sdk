// A minimal demo-seller payment helper, returning a settlement in the SAME
// shape wallet.x402.fetch documents (X402Settlement: { transaction, payer,
// asset, amount, network }) rather than inventing a bespoke result format
// for this one demo use case (#1113).
//
// NOTE: a full demo-seller integration helper is issue #1110/#1111 in this
// batch and is not yet in src/ or contrib/ as of this PR (assigned to a
// different batch issue, not implemented here per the "never branch one
// persona on another" scope of this PR). This is a self-contained stand-in
// covering only the settlement-shape-consistency requirement #1113 actually
// asks for — it does not attempt the USDC acquisition or real network calls
// (see combined-funding-setup.ts elsewhere in this folder for that).
//
// Run with: npx tsx demo-seller-payment-helper.ts

import type { X402Settlement } from "../../src/x402-types";

export interface DemoSellerPayDeps {
  /** Performs the actual payment submission, returning the chain fields this
   * helper reshapes into X402Settlement. Injected so this stays testable and
   * network-free. */
  submitPayment(payer: string, amount: bigint): Promise<{ transactionHash: string }>;
}

const USDC_ASSET = "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

/**
 * Pays the demo seller and returns the result in the standard X402Settlement
 * shape — the same { transaction, payer, asset, amount, network } object
 * wallet.x402.fetch's settlement callback receives (src/x402-types.ts). This
 * is an explicit design choice: a demo helper's result should be usable
 * anywhere an X402Settlement is expected (e.g. a shared receipt-formatting
 * function), not a bespoke shape a caller has to special-case.
 */
export async function payDemoSeller(
  deps: DemoSellerPayDeps,
  payer: string,
  amount: bigint,
): Promise<X402Settlement> {
  const { transactionHash } = await deps.submitPayment(payer, amount);
  // No wrapping/transforming beyond picking the right field names — the
  // chain's own transaction hash and the caller's payer/amount pass through
  // unchanged, and asset/network are fixed for the demo seller's one offer.
  return {
    transaction: transactionHash,
    payer,
    asset: USDC_ASSET,
    amount,
    network: "testnet",
  };
}

async function main() {
  const settlement = await payDemoSeller(
    { submitPayment: async () => ({ transactionHash: "fake-settlement-tx" }) },
    "CBUYER0000000000000000000000000000000000000000000000000",
    1_000_000n,
  );
  console.log("Settlement:", settlement);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
