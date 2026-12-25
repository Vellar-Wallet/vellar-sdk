// Opt-in integration test (#1110): exercises payDemoSeller against the REAL,
// deployed demo seller (https://vellar-seller-demo.onrender.com) using a real
// funded testnet account and the SDK's real wallet.x402.fetch. Excluded from
// `npm test` by vitest.config.ts's `**/*.integration.test.ts` glob, matching
// the pattern in contrib/vellar-sdk-867-869-870-871/869-local-facilitator-integration.
//
// Requires a funded testnet ed25519 key (used directly as the raw signer, as
// the sibling local-facilitator integration test below does) over an account
// holding the demo seller's accepted USDC
// (see usdc-acquisition.ts in this folder, or facilitator.md's manual steps).
// Set:
//   VELLAR_X402_SIGNER_SECRET=<ed25519 secret for the session-key signer>
//   VELLAR_X402_RPC_URL=<Soroban RPC URL, e.g. soroban-testnet.stellar.org>
//   VELLAR_X402_SIM_SOURCE=<funded classic G-account, simulation source only>
// Skipped (not failed) when unset, so CI stays green without live network
// access. Uses createX402Client directly rather than the full
// createVellarWallet (which also needs a PasskeyKit/backend/SAC client) —
// this exercises the exact same code path wallet.x402.fetch delegates to
// (see src/x402-facade.ts), matching the pattern in
// contrib/vellar-sdk-867-869-870-871/869-local-facilitator-integration.

import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { createX402Client } from "../../src/x402-client.js";
import { payDemoSeller } from "./demo-seller-pay.js";

const signerSecret = process.env.VELLAR_X402_SIGNER_SECRET;
const rpcUrl = process.env.VELLAR_X402_RPC_URL;
const simulationSourceAccount = process.env.VELLAR_X402_SIM_SOURCE;

const skipReason =
  !signerSecret || !rpcUrl || !simulationSourceAccount
    ? "set VELLAR_X402_SIGNER_SECRET, VELLAR_X402_RPC_URL, and " +
      "VELLAR_X402_SIM_SOURCE to run against the live demo seller (see README.md)"
    : null;

const title =
  skipReason === null
    ? "payDemoSeller against the live deployed demo seller"
    : `payDemoSeller against the live deployed demo seller (skipped: ${skipReason})`;

describe.skipIf(skipReason !== null)(title, () => {
  it("reports a settled payment when run against the live demo seller", async () => {
    const keypair = Keypair.fromSecret(signerSecret!);
    const signer = {
      address: keypair.publicKey(),
      async signAuthEntry(xdr: string) {
        const signature = keypair.sign(Buffer.from(xdr, "base64"));
        return Buffer.from(signature).toString("base64");
      },
    };

    const client = createX402Client({
      signer,
      rpcUrl: rpcUrl!,
      network: "testnet",
      simulationSourceAccount: simulationSourceAccount!,
    });

    const result = await payDemoSeller(
      { x402: client },
      {
        maxAmount: 2_000_000n, // 0.2 USDC (7 decimals), above the documented 0.1 price
        query: { topic: "perseverance" },
      },
    );

    expect(result.paid).toBe(true);
    expect(result.settlement?.transaction).toMatch(/^[0-9a-f]{64}$/i);
    expect(result.response.ok).toBe(true);
  }, 30_000);
});
