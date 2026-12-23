// Example: generate a fresh testnet keypair, fund it via the Friendbot helper
// (contrib/examples/faucet-helper), and print a ready-to-use x402 config
// snippet with the funded address as simulationSourceAccount.
//
// Run with: npx tsx friendbot-funding-flow.ts

import { Keypair } from "@stellar/stellar-sdk";
import { requestTestnetFunds, type FaucetOptions } from "../examples/faucet-helper";

export interface FundedAccount {
  publicKey: string;
  secretKey: string;
}

/** Generates a fresh keypair and funds it via Friendbot, returning both keys
 * so the caller can use the public key as simulationSourceAccount and keep
 * the secret for any later signing. */
export async function fundFreshAccount(opts?: FaucetOptions): Promise<FundedAccount> {
  const keypair = Keypair.random();
  await requestTestnetFunds(keypair.publicKey(), opts);
  return { publicKey: keypair.publicKey(), secretKey: keypair.secret() };
}

/** Builds the x402 config snippet a reader would paste in, using the funded
 * account as simulationSourceAccount. */
export function x402ConfigSnippet(account: FundedAccount): string {
  return [
    "const x402Config = {",
    `  simulationSourceAccount: "${account.publicKey}",`,
    "  // ...other x402 config fields (facilitatorUrl, network, etc.)",
    "};",
  ].join("\n");
}

async function main() {
  const account = await fundFreshAccount();
  console.log(`Funded fresh account: ${account.publicKey}`);
  console.log();
  console.log(x402ConfigSnippet(account));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
