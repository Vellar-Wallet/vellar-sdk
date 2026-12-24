// Example: check a given network passphrase string against the known
// testnet/mainnet passphrases, returning which network it matches (or null
// if unknown). Comparison is case-sensitive and exact — a passphrase with
// different casing or extra whitespace does NOT match.
//
// Run with: npx tsx validate-passphrase.ts

import { TESTNET } from "../../../src/config";

// The canonical mainnet passphrase (src/config.ts's MAINNET.networkPassphrase)
// — reproduced here as a literal instead of importing the bare MAINNET
// constant (#862): src/config.ts explicitly discourages referencing MAINNET
// directly (it ships with rpcUrl/walletWasmHash intentionally blank), and
// this example only needs the passphrase. src/config.test.ts asserts
// MAINNET.networkPassphrase matches this literal, so drift still fails CI.
const MAINNET_NETWORK_PASSPHRASE = "Public Global Stellar Network ; September 2015";

export type NetworkMatch = "testnet" | "mainnet" | null;

/** Exact, case-sensitive match against TESTNET.networkPassphrase / the
 * mainnet passphrase above. Returns null for anything else, including a
 * passphrase that only differs by case or surrounding whitespace. */
export function matchNetworkPassphrase(passphrase: string): NetworkMatch {
  if (passphrase === TESTNET.networkPassphrase) return "testnet";
  if (passphrase === MAINNET_NETWORK_PASSPHRASE) return "mainnet";
  return null;
}

function main() {
  const examples = [
    TESTNET.networkPassphrase,
    MAINNET_NETWORK_PASSPHRASE,
    "Not a real passphrase",
    TESTNET.networkPassphrase.toLowerCase(), // wrong case — does not match
  ];

  for (const passphrase of examples) {
    console.log(`"${passphrase}" -> ${matchNetworkPassphrase(passphrase) ?? "unknown"}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
