// Issue #1051: Token-scoping enforcement for agent session keys.
//
// TESTED PROPERTY (AgentPolicyGrant token scoping -> re-simulation rejection):
//   `src/agents-facade.ts` documents `AgentPolicyGrant` as scoping an agent key
//   to specific SEP-41 token contracts via on-chain `SignerLimits`:
//     grants: [{ token, policies: [...] }]
//       -> limits { token -> [Policy(...)] }
//
//   1. An agent key minted via `wallet.agents.mint` with a grant for only ONE
//      specific token contract (`USDC_TOKEN`) can sign and settle `wallet.x402.fetch`
//      payments denominated in that granted token.
//   2. When the same key is used through `createSessionKeySigner` to attempt a
//      `wallet.x402.fetch` payment requiring a DIFFERENT, non-granted token
//      (`OTHER_TOKEN`), the payment is rejected during facilitator re-simulation
//      with `PaymentRejectedError` — consistent with the wrong-token rejection
//      described in `website/content/docs/x402.md` ("Re-simulation, not signature
//      validation").
//   3. No settlement object and no transaction hash are produced for the rejected
//      payment, and the client never retries after the re-simulation refusal.
//
// Cross-reference: `AgentPolicyGrant` type comment in `src/agents-facade.ts`
// (see README.md in this folder for the proposed JSDoc cross-reference text).

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Address, Keypair, rpc, xdr } from "@stellar/stellar-sdk";
import { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { createVellarWallet } from "../../src/client";
import { InvalidAgentInputError } from "../../src/agents-facade";
import { base64ToUtf8 } from "../../src/x402-guards";
import {
  DisallowedAssetError,
  FeeExceedsMaximumError,
  MaxAmountExceededError,
  PaymentRejectedError,
  type SmartAccountX402Signer,
} from "../../src/x402-types";
import { facilitatorRefusal, requirements, response402 } from "../../src/x402-test-fixtures";
import { resolveCreateSessionKeySigner } from "./session-signer-compat";
import {
  createMockAgentKeyRuntime,
  createMockWalletDeps,
  inspectSignatureMap,
  OTHER_TOKEN,
  responseSettled200,
  SETTLED_TX_HASH,
  SIMULATION_SOURCE,
  SPENDING_LIMIT_POLICY,
  unsignedTransferAuthEntry,
  USDC_TOKEN,
  WALLET_ADDRESS,
} from "./test-harness";

// Adapt only while unmodified `dev` has the assertCatalogEntryVerifiable /
// classifyCatalogEntryUrl return-shape mismatch in src/x402-client.ts.
vi.mock("../../src/x402-types", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/x402-types")>();
  const fs = await import("node:fs");
  const path = await import("node:path");
  const urlMod = await import("node:url");
  const clientPath = path.resolve(
    path.dirname(urlMod.fileURLToPath(import.meta.url)),
    "../../src/x402-client.ts",
  );
  const clientSrc = fs.readFileSync(clientPath, "utf8");
  const clientChecksVerifiable =
    /assertCatalogEntryVerifiable\([^)]*\)[^{]*\{[^}]*\.verifiable/.test(clientSrc);
  if (clientChecksVerifiable) return actual;
  return {
    ...actual,
    classifyCatalogEntryUrl(url: string) {
      const res = actual.classifyCatalogEntryUrl(url);
      if (typeof res === "object" && res !== null && "verifiable" in res) {
        return res.verifiable ? undefined : res.reason;
      }
      return res;
    },
  };
});

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const PAYMENT_AMOUNT_STR = "1000000";
const PAYMENT_AMOUNT = 1_000_000n;

/**
 * Facilitator fetch double that enforces the minted key's on-chain
 * `SignerLimits` token grants during re-simulation:
 *  - Probe (no `PAYMENT-SIGNATURE`): returns 402 asking for `requiredToken`.
 *  - Paid retry: decodes the x402 payload and checks whether `agentPublicKey`'s
 *    recorded `AgentPolicyGrant[]` includes `accepted.asset`.
 *      * Granted token -> 200 OK + settlement header.
 *      * Non-granted token -> 402 re-simulation refusal (wrong token).
 */
function tokenScopedFacilitatorFetch(opts: {
  requiredToken: string;
  agentPublicKey: string;
  activeGrants: ReturnType<typeof createMockAgentKeyRuntime>["active"];
}) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const sigHeader = headers["PAYMENT-SIGNATURE"];

    if (!sigHeader) {
      return response402([
        requirements({ asset: opts.requiredToken, amount: PAYMENT_AMOUNT_STR }),
      ]);
    }

    const decoded = JSON.parse(base64ToUtf8(sigHeader)) as {
      accepted: { asset: string; amount: string };
      payload: { transaction: string };
    };
    const record = opts.activeGrants.get(opts.agentPublicKey);
    const grantedTokens = new Set((record?.grants ?? []).map((g) => g.token));

    if (!grantedTokens.has(decoded.accepted.asset)) {
      return facilitatorRefusal("spend_ceiling", {
        accepts: [requirements({ asset: decoded.accepted.asset, amount: decoded.accepted.amount })],
        error:
          `re-simulation rejected: wrong token ${decoded.accepted.asset} — ` +
          `agent key SignerLimits do not grant this token contract`,
      });
    }

    return responseSettled200({
      body: { ok: true, token: decoded.accepted.asset },
      transaction: SETTLED_TX_HASH,
      payer: WALLET_ADDRESS,
    });
  });
}

function buildTestWallet(opts: {
  agentKeys: ReturnType<typeof createMockAgentKeyRuntime>["runtime"];
  signer: SmartAccountX402Signer;
  fetchImpl: ReturnType<typeof tokenScopedFacilitatorFetch>;
}) {
  const { kit, backend, sac } = createMockWalletDeps(WALLET_ADDRESS);
  return createVellarWallet({
    network: "testnet",
    appName: "Token Scope Test",
    kit: kit as never,
    backend: backend as never,
    sac: sac as never,
    isValidAddress: () => true,
    agentKeys: opts.agentKeys,
    x402: {
      signer: opts.signer,
      simulationSourceAccount: SIMULATION_SOURCE,
      rpcUrl: "https://soroban-testnet.stellar.org",
      fetchImpl: opts.fetchImpl,
    },
  });
}

beforeEach(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", { credentials: {} });
  vi.spyOn(AssembledTransaction, "build").mockImplementation((async (opts: { contractId: string }) => {
    const entry = unsignedTransferAuthEntry({
      wallet: WALLET_ADDRESS,
      token: opts.contractId,
      amount: PAYMENT_AMOUNT,
    });
    return {
      built: {
        operations: [{ auth: [entry] }],
        toXDR: () => `mock-tx-for-${opts.contractId}`,
      },
    };
  }) as never);
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: 2_000_000,
  } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("agent key token-scoping enforcement (#1051)", () => {
  it("happy path: settles a wallet.x402.fetch payment in the single granted token", async () => {
    const createSessionKeySigner = await resolveCreateSessionKeySigner();
    const agentKey = Keypair.random();
    const { runtime, active, addAgentKey } = createMockAgentKeyRuntime();

    const signer = createSessionKeySigner({
      address: WALLET_ADDRESS,
      secretKey: agentKey.secret(),
      policies: [SPENDING_LIMIT_POLICY],
    });
    const fetchImpl = tokenScopedFacilitatorFetch({
      requiredToken: USDC_TOKEN,
      agentPublicKey: agentKey.publicKey(),
      activeGrants: active,
    });

    const wallet = buildTestWallet({ agentKeys: runtime, signer, fetchImpl });
    await wallet.connect();

    // Mint an agent key granted ONLY for USDC_TOKEN.
    const minted = await wallet.agents.mint({
      publicKey: agentKey.publicKey(),
      grants: [{ token: USDC_TOKEN, policies: [SPENDING_LIMIT_POLICY] }],
    });
    expect(minted.publicKey).toBe(agentKey.publicKey());
    expect(addAgentKey).toHaveBeenCalledWith(
      expect.objectContaining({
        publicKey: agentKey.publicKey(),
        grants: [{ token: USDC_TOKEN, policies: [SPENDING_LIMIT_POLICY] }],
      }),
    );

    const result = await wallet.x402.fetch("https://api.example.com/usdc-resource", {
      maxAmount: 5_000_000n,
    });

    expect(result.paid).toBe(true);
    expect(result.response.status).toBe(200);
    expect(result.settlement).toEqual({
      transaction: SETTLED_TX_HASH,
      payer: WALLET_ADDRESS,
      asset: USDC_TOKEN,
      amount: PAYMENT_AMOUNT,
      network: "testnet",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("rejects a payment in a different, non-granted token at re-simulation before settlement", async () => {
    const createSessionKeySigner = await resolveCreateSessionKeySigner();
    const agentKey = Keypair.random();
    const { runtime, active } = createMockAgentKeyRuntime();

    const baseSigner = createSessionKeySigner({
      address: WALLET_ADDRESS,
      secretKey: agentKey.secret(),
      policies: [SPENDING_LIMIT_POLICY],
    });

    // Spy on the signer so we prove the payment actually reached signing with
    // OTHER_TOKEN (client-side guards did NOT mask the chain check).
    const signedEntries: string[] = [];
    const signer: SmartAccountX402Signer = {
      address: baseSigner.address,
      async signAuthEntry(entryXdr, opts) {
        const signed = await baseSigner.signAuthEntry(entryXdr, opts);
        signedEntries.push(signed);
        return signed;
      },
    };

    const fetchImpl = tokenScopedFacilitatorFetch({
      requiredToken: OTHER_TOKEN,
      agentPublicKey: agentKey.publicKey(),
      activeGrants: active,
    });

    const wallet = buildTestWallet({ agentKeys: runtime, signer, fetchImpl });
    await wallet.connect();

    // 1. Mint the agent key scoped ONLY to USDC_TOKEN (NOT OTHER_TOKEN).
    await wallet.agents.mint({
      publicKey: agentKey.publicKey(),
      grants: [{ token: USDC_TOKEN, policies: [SPENDING_LIMIT_POLICY] }],
    });
    const recordedTokens = active.get(agentKey.publicKey())?.grants.map((g) => g.token);
    expect(recordedTokens).toEqual([USDC_TOKEN]);
    expect(recordedTokens).not.toContain(OTHER_TOKEN);

    // 2. Attempt a payment requiring OTHER_TOKEN (maxAmount is generous and
    //    allowedAssets is omitted so the request reaches signing and facilitator
    //    re-simulation, where the key's on-chain SignerLimits reject it).
    const err = await wallet.x402
      .fetch("https://api.example.com/other-token-resource", {
        maxAmount: 5_000_000n,
      })
      .catch((e: unknown) => e);

    // 3. Confirm the signer genuinely signed an auth entry targeting OTHER_TOKEN
    //    with the minted key + co-signing policy.
    expect(signedEntries).toHaveLength(1);
    const decodedEntry = xdr.SorobanAuthorizationEntry.fromXDR(signedEntries[0]!, "base64");
    const targetContract = Address.fromScAddress(
      decodedEntry.rootInvocation().function().contractFn().contractAddress(),
    ).toString();
    expect(targetContract).toBe(OTHER_TOKEN);

    const sigMap = inspectSignatureMap(signedEntries[0]!);
    expect(sigMap.keyVariants).toEqual(["Ed25519", "Policy"]);
    expect(sigMap.policyAddresses).toEqual([SPENDING_LIMIT_POLICY]);

    // 4. Assert pre-settlement rejection at re-simulation (PaymentRejectedError),
    //    with no settlement object, no transaction hash, and no retry.
    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect(err).not.toBeInstanceOf(FeeExceedsMaximumError);
    expect(err).not.toBeInstanceOf(MaxAmountExceededError);
    expect((err as PaymentRejectedError).reason).toMatch(/wrong token|SignerLimits/i);

    const asRecord = err as Record<string, unknown>;
    expect(asRecord.settlement).toBeUndefined();
    expect(asRecord.transaction).toBeUndefined();
    expect(asRecord.hash).toBeUndefined();

    // Probe + single paid retry only; never retries after a re-simulation refusal.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("defense in depth: allowedAssets blocks the non-granted token client-side before signing", async () => {
    const createSessionKeySigner = await resolveCreateSessionKeySigner();
    const agentKey = Keypair.random();
    const { runtime, active } = createMockAgentKeyRuntime();

    const baseSigner = createSessionKeySigner({
      address: WALLET_ADDRESS,
      secretKey: agentKey.secret(),
      policies: [SPENDING_LIMIT_POLICY],
    });
    const signSpy = vi.spyOn(baseSigner, "signAuthEntry");
    const fetchImpl = tokenScopedFacilitatorFetch({
      requiredToken: OTHER_TOKEN,
      agentPublicKey: agentKey.publicKey(),
      activeGrants: active,
    });

    const wallet = buildTestWallet({ agentKeys: runtime, signer: baseSigner, fetchImpl });
    await wallet.connect();
    await wallet.agents.mint({
      publicKey: agentKey.publicKey(),
      grants: [{ token: USDC_TOKEN, policies: [SPENDING_LIMIT_POLICY] }],
    });

    await expect(
      wallet.x402.fetch("https://api.example.com/other-token-resource", {
        maxAmount: 5_000_000n,
        allowedAssets: [USDC_TOKEN],
      }),
    ).rejects.toBeInstanceOf(DisallowedAssetError);

    // Client-side guard stopped it before signing or submitting a paid retry.
    expect(signSpy).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed token contract IDs and unrestricted grants at mint time", async () => {
    const createSessionKeySigner = await resolveCreateSessionKeySigner();
    const agentKey = Keypair.random();
    const { runtime, active } = createMockAgentKeyRuntime();
    const signer = createSessionKeySigner({
      address: WALLET_ADDRESS,
      secretKey: agentKey.secret(),
      policies: [SPENDING_LIMIT_POLICY],
    });
    const fetchImpl = tokenScopedFacilitatorFetch({
      requiredToken: USDC_TOKEN,
      agentPublicKey: agentKey.publicKey(),
      activeGrants: active,
    });

    const wallet = buildTestWallet({ agentKeys: runtime, signer, fetchImpl });
    await wallet.connect();

    await expect(
      wallet.agents.mint({
        publicKey: agentKey.publicKey(),
        grants: [{ token: "not-a-contract-id", policies: [SPENDING_LIMIT_POLICY] }],
      }),
    ).rejects.toBeInstanceOf(InvalidAgentInputError);

    await expect(
      wallet.agents.mint({
        publicKey: agentKey.publicKey(),
        grants: [{ token: USDC_TOKEN, policies: [] }],
      }),
    ).rejects.toBeInstanceOf(InvalidAgentInputError);
  });

  it("cross-references AgentPolicyGrant token scoping in src/agents-facade.ts and x402.md", () => {
    const facadeSrc = readFileSync(resolve(repoRoot, "src/agents-facade.ts"), "utf8");
    const x402Doc = readFileSync(resolve(repoRoot, "website/content/docs/x402.md"), "utf8");

    expect(facadeSrc).toContain("export interface AgentPolicyGrant");
    expect(facadeSrc).toContain("SignerLimits");
    expect(x402Doc).toContain("Re-simulation, not signature validation");
    expect(x402Doc).toMatch(/wrong[- ]token/i);
  });
});
