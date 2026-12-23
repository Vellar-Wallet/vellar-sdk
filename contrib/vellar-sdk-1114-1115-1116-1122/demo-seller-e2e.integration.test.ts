// Opt-in integration test (#1114): exercises the FULL documented flow against
// the real, deployed demo seller on testnet — funding, discovery, quote, and
// payment — using the SDK's own createX402Client (the same code path
// wallet.x402.fetch delegates to, see src/x402-facade.ts).
//
// Gating (#1116 safety guard documented inline, matching the convention in
// CONTRIBUTING.md's "Integration testing" section for other opt-in suites):
//   - Excluded from `npm test` by vitest.config.ts's `**/*.integration.test.ts`
//     glob, run only via a dedicated opt-in command (see README.md).
//   - assertTestnetNetwork() is called FIRST, before any network credential is
//     read or any request is made, refusing with NotTestnetError if this test
//     is ever pointed at a network other than "testnet" (see network-guard.ts
//     and its own direct unit tests in network-guard.test.ts, which prove the
//     guard itself works without needing the live network).
//   - Settlement is independently re-verified against Horizon (never trusted
//     from the facilitator's own response), per #1114's requirement.
//
// Required env vars (see README.md for how to obtain each):
//   VELLAR_X402_NETWORK            — must be "testnet" (checked by the guard)
//   VELLAR_X402_SIGNER_SECRET      — ed25519 secret funded with demo-seller USDC
//   VELLAR_X402_RPC_URL            — Soroban RPC URL
//   VELLAR_X402_SIM_SOURCE         — funded classic G-account, sim source only
// Skipped (not failed) when any is unset, so CI stays green without live
// network access.

import { describe, expect, it } from "vitest";
import { Horizon, Keypair } from "@stellar/stellar-sdk";
import { createX402Client } from "../../src/x402-client.js";
import { assertTestnetNetwork } from "./network-guard.js";

// The documented live demo seller (website/content/docs/facilitator.md,
// "Paying the deployed demo seller"). Self-contained here rather than
// importing another contrib folder's helper, since separate batch PRs in
// this repo never share commits with each other.
const DEMO_SELLER_URL = "https://vellar-seller-demo.onrender.com/quote";

const network = process.env.VELLAR_X402_NETWORK;
const signerSecret = process.env.VELLAR_X402_SIGNER_SECRET;
const rpcUrl = process.env.VELLAR_X402_RPC_URL;
const simulationSourceAccount = process.env.VELLAR_X402_SIM_SOURCE;

const skipReason =
  !network || !signerSecret || !rpcUrl || !simulationSourceAccount
    ? "set VELLAR_X402_NETWORK=testnet, VELLAR_X402_SIGNER_SECRET, " +
      "VELLAR_X402_RPC_URL, and VELLAR_X402_SIM_SOURCE to run the full " +
      "demo-seller end-to-end flow (see README.md)"
    : null;

const title =
  skipReason === null
    ? "demo-seller end-to-end flow against the live deployed demo seller"
    : `demo-seller end-to-end flow against the live deployed demo seller (skipped: ${skipReason})`;

describe.skipIf(skipReason !== null)(title, () => {
  it("pays the demo seller and independently verifies the settlement on Horizon", async () => {
    // Safety guard first (#1116) — before any secret is read or any request made.
    assertTestnetNetwork(network!);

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

    const result = await client.fetch(`${DEMO_SELLER_URL}?topic=perseverance`, {
      maxAmount: 2_000_000n, // 0.2 USDC (7 decimals), above the documented 0.1 price
    });

    expect(result.paid).toBe(true);
    expect(result.settlement).toBeDefined();

    const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
    const horizonTx = await horizon
      .transactions()
      .transaction(result.settlement!.transaction)
      .call();
    expect(horizonTx.successful).toBe(true);
  }, 30_000);
});
