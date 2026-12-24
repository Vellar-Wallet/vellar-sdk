// Example: print the canonical Stellar mainnet network passphrase and its
// CAIP-2 identifier. Pure constant lookup — no network calls.
//
// Run with: npx tsx mainnet-network-info.ts

// The canonical mainnet passphrase (src/config.ts's MAINNET.networkPassphrase)
// — reproduced here as a literal instead of importing the bare MAINNET
// constant (#862), since src/config.ts explicitly discourages referencing it
// directly: MAINNET ships with rpcUrl/walletWasmHash intentionally blank, and
// mainnetConfig() is the supported way to get a complete config. This example
// only needs the passphrase, a verified field, so it skips mainnetConfig()'s
// required rpcUrl/walletWasmHash instead of inventing placeholder values.
// src/config.test.ts asserts MAINNET.networkPassphrase matches this literal.
export const MAINNET_NETWORK_PASSPHRASE = "Public Global Stellar Network ; September 2015";

// The CAIP-2 identifier vellar-sdk's x402 client maps mainnet to internally
// (src/x402-client.ts's CAIP2_BY_NETWORK / src/x402-types.ts's
// PaymentRequirements.network doc) — not exported as a named constant, so
// it's reproduced here as the same literal.
export const MAINNET_CAIP2 = "stellar:pubnet";

function main() {
  console.log("Network passphrase:", MAINNET_NETWORK_PASSPHRASE);
  console.log("CAIP-2 identifier: ", MAINNET_CAIP2);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
