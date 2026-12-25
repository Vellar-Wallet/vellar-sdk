// Example: the complete setup sequence for paying the deployed demo seller
// with real testnet funds — Friendbot XLM funding (for
// simulationSourceAccount, website/content/docs/x402.md) followed by the
// two-step USDC acquisition documented in facilitator.md ("Paying the
// deployed demo seller"): fund with Friendbot, then buy USDC on the testnet
// DEX with the Friendbot XLM via a path payment.
//
// This extends the Friendbot contrib example elsewhere in this batch
// (contrib/vellar-sdk-1104-1105-1108-1109/friendbot-funding-flow.ts) to also
// cover the USDC leg, rather than duplicating the Friendbot call.
//
// Run with: npx tsx combined-funding-setup.ts

import {
  Asset,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { requestTestnetFunds } from "../examples/faucet-helper";

/** Circle's official testnet USDC issuer, per facilitator.md. */
export const TESTNET_USDC = new Asset(
  "USDC",
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
);

export interface FundingDeps {
  horizon: Pick<Horizon.Server, "loadAccount" | "submitTransaction">;
}

export interface CombinedFundingResult {
  publicKey: string;
  secretKey: string;
  /** The transaction hash of the USDC acquisition (changeTrust + path payment). */
  usdcAcquisitionTx: string;
}

/**
 * Step 1 (XLM, for simulationSourceAccount): fund a fresh keypair via
 * Friendbot. Step 2 (USDC, for the actual payment asset): open a trustline
 * and buy USDC on the testnet DEX using the just-funded XLM via
 * pathPaymentStrictReceive — the exact sequence facilitator.md documents for
 * paying the deployed demo seller.
 */
export async function setUpDemoSellerFunding(
  deps: FundingDeps,
  usdcAmount = "0.5",
): Promise<CombinedFundingResult> {
  const payer = Keypair.random();

  // Step 1: XLM via Friendbot.
  await requestTestnetFunds(payer.publicKey());

  // Step 2: USDC via a testnet DEX path payment funded by the Friendbot XLM.
  const account = await deps.horizon.loadAccount(payer.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: "1000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.changeTrust({ asset: TESTNET_USDC }))
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: "1000",
        destination: payer.publicKey(),
        destAsset: TESTNET_USDC,
        destAmount: usdcAmount,
      }),
    )
    .setTimeout(60)
    .build();
  tx.sign(payer);

  const result = await deps.horizon.submitTransaction(tx);

  return {
    publicKey: payer.publicKey(),
    secretKey: payer.secret(),
    usdcAcquisitionTx: result.hash,
  };
}

async function main() {
  const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
  const result = await setUpDemoSellerFunding({ horizon });
  console.log("Funded account:", result.publicKey);
  console.log("USDC acquisition tx:", result.usdcAcquisitionTx);
  console.log("Ready to pay the deployed demo seller at https://vellar-seller-demo.onrender.com/quote");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
