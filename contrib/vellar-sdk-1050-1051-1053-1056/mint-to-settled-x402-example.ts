/**
 * Issue #1050: Runnable end-to-end example connecting all four steps in sequence:
 *
 *   1. Define a spending-limit policy grant (`AgentPolicyGrant`)
 *   2. Mint an agent key with `wallet.agents.mint(...)`
 *   3. Construct a session key signer with `createSessionKeySigner(...)`
 *   4. Pay an HTTP 402 resource via `wallet.x402.fetch(...)` and inspect `X402Settlement`
 *
 * Designed to run hermetically against injected/mocked dependencies (no network,
 * no chain, no browser WebAuthn required) while exercising the real SDK facades
 * and schemas (`createVellarWallet`, `AgentPolicyGrant`, `MintAgentResult`,
 * `SmartAccountX402Signer`, `X402Response`).
 */

import { Keypair } from "@stellar/stellar-sdk";
import { createVellarWallet, type VellarWalletConfig } from "../../src/client";
import type { AgentKeyRuntime, AgentPolicyGrant, MintAgentResult } from "../../src/agents-facade";
import type { FetchLike } from "../../src/x402-client";
import type { Network } from "../../src/types";
import type { SmartAccountX402Signer, X402Response } from "../../src/x402-types";
import {
  resolveCreateSessionKeySigner,
  type CreateSessionKeySignerFn,
} from "./session-signer-compat";

export interface MintToSettledFlowConfig {
  /** Smart-account C-address that holds funds and owns the minted agent key. */
  walletAddress: string;
  /** Target network ("testnet" | "mainnet"). */
  network?: Network;
  /** SEP-41 token contract ID (C...) the agent is granted to spend. */
  tokenContractId: string;
  /** On-chain policy contract IDs (C...) that must co-sign transfers of `tokenContractId`. */
  policyContractIds: readonly string[];
  /** Optional key expiration (defaults to 7 days from now). */
  expiresAt?: Date | number;
  /** Optional pre-generated agent keypair (defaults to `Keypair.random()`). */
  agentKeypair?: Keypair;
  /** Funded classic G-account used strictly for Soroban simulation. */
  simulationSourceAccount: string;
  /** Soroban RPC URL used for x402 simulation. */
  rpcUrl?: string;
  /** Paid resource URL to fetch via `wallet.x402.fetch`. */
  resourceUrl: string;
  /** Client-side per-request ceiling in base units. */
  maxAmount: bigint;
  /** Optional client-side asset allowlist (defaults to `[tokenContractId]`). */
  allowedAssets?: string[];
  /** Host-wired wallet dependencies (mocked in tests/examples). */
  kit: VellarWalletConfig["kit"];
  backend: VellarWalletConfig["backend"];
  sac: VellarWalletConfig["sac"];
  /** Passkey-signed admin runtime for `wallet.agents.mint`. Omit to test unconfigured failure. */
  agentKeys?: AgentKeyRuntime;
  /** Injected fetch implementation (mocked facilitator + seller in hermetic runs). */
  fetchImpl: FetchLike;
  /** Optional signer factory override (defaults to `resolveCreateSessionKeySigner()`). */
  createSessionKeySigner?: CreateSessionKeySignerFn;
}

export interface MintToSettledFlowResult {
  /** The AgentPolicyGrant passed to `wallet.agents.mint`. */
  grant: AgentPolicyGrant;
  /** Result returned by `wallet.agents.mint`. */
  minted: MintAgentResult;
  /** The session key signer constructed from the minted keypair. */
  signer: SmartAccountX402Signer;
  /** Full response returned by `wallet.x402.fetch` (including `paid` and `settlement`). */
  payment: X402Response;
  /** Parsed JSON body of the unlocked resource when status is 2xx. */
  body: unknown;
}

/**
 * Execute the complete flow from `wallet.agents.mint` through
 * `createSessionKeySigner` construction to a settled `wallet.x402.fetch` payment.
 */
export async function runMintToSettledX402Flow(
  config: MintToSettledFlowConfig,
): Promise<MintToSettledFlowResult> {
  const network: Network = config.network ?? "testnet";
  const rpcUrl = config.rpcUrl ?? "https://soroban-testnet.stellar.org";
  const agentKey = config.agentKeypair ?? Keypair.random();
  const expiresAt = config.expiresAt ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  // Step 1: Define the spending-limit policy grant for the token.
  const grant: AgentPolicyGrant = {
    token: config.tokenContractId,
    policies: [...config.policyContractIds],
  };

  // Step 2: Connect the admin wallet and mint the scoped agent key on-chain.
  const adminWallet = createVellarWallet({
    network,
    appName: "Vellar Admin",
    kit: config.kit,
    backend: config.backend,
    sac: config.sac,
    isValidAddress: () => true,
    agentKeys: config.agentKeys,
  });
  await adminWallet.connect();

  const minted = await adminWallet.agents.mint({
    publicKey: agentKey.publicKey(),
    grants: [grant],
    expiresAt,
    store: "persistent",
  });

  // Step 3: Construct the headless session key signer from the minted keypair,
  // carrying the exact policy contract IDs that must co-sign inside __check_auth.
  const buildSigner = config.createSessionKeySigner ?? (await resolveCreateSessionKeySigner());
  const signer = buildSigner({
    address: config.walletAddress,
    secretKey: agentKey.secret(),
    policies: grant.policies,
  });

  // Step 4: Wire the signer into an x402-enabled wallet handle and pay for the resource.
  const agentWallet = createVellarWallet({
    network,
    appName: "Vellar Autonomous Agent",
    kit: config.kit,
    backend: config.backend,
    sac: config.sac,
    isValidAddress: () => true,
    x402: {
      signer,
      simulationSourceAccount: config.simulationSourceAccount,
      rpcUrl,
      fetchImpl: config.fetchImpl,
    },
  });

  const payment = await agentWallet.x402.fetch(config.resourceUrl, {
    maxAmount: config.maxAmount,
    ...(config.allowedAssets ? { allowedAssets: config.allowedAssets } : {}),
  });

  let body: unknown;
  const contentType = payment.response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    body = await payment.response.clone().json();
  } else {
    body = await payment.response.clone().text();
  }

  return { grant, minted, signer, payment, body };
}
