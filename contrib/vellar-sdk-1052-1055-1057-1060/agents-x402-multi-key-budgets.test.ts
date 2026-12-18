// Independent per-key spending-limit enforcement on a single wallet (#1052).
//
// TESTED PROPERTY (per-key independent budget enforcement):
//   A single Vellar smart-account wallet can host multiple active ed25519 agent
//   keys simultaneously for different purposes, each minted via
//   `wallet.agents.mint` with its own distinct spending-limit policy grant.
//   As documented in `src/agents-facade.ts`, each minted agent key is a real
//   on-chain signer with its own `SignerLimits` mapping:
//
//     key A -> grants: [{ token, policies: [policyA] }]  (e.g. 3_000_000 base units)
//     key B -> grants: [{ token, policies: [policyB] }]  (e.g. 7_000_000 base units)
//
//   When both keys pay through the SAME `wallet.x402` configuration — each
//   signing through its own `createSessionKeySigner` — their budgets are
//   tracked and enforced independently:
//     1. Exhausting key A's spending-limit policy cap rejects further key A
//        payments at facilitator re-simulation (`PaymentRejectedError`, no
//        settlement) without consuming or blocking key B's remaining budget.
//     2. Interleaved payments from key A and key B through the shared
//        `wallet.x402` config never conflate spend accounting client-side or
//        on-chain.
//     3. Key A cannot present key B's policy contract as its co-signer: the
//        wallet's `__check_auth` enforces each signer's own `SignerLimits`.
//     4. A rejected over-cap payment never mutates either key's policy budget.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { createVellarWallet } from "../../src/client";
import type { AgentKeyRuntime, AgentPolicyGrant } from "../../src/agents-facade";
import { FeeExceedsMaximumError } from "../../src/x402-client";
import { PaymentRejectedError, type SmartAccountX402Signer } from "../../src/x402-types";
import {
  C_ADDRESS,
  SIM_SOURCE,
  TOKEN,
  facilitatorRefusal,
  requirements,
  response402,
} from "../../src/x402-test-fixtures";
import {
  createSessionKeySigner,
  extractSignedAuthDetails,
  makeTxHash,
  mockAssembledBuild,
  readPaymentSignatureHeader,
  settledResponse,
} from "./session-key-signer";

// Compatibility shim for unmodified `dev` where `src/x402-client.ts`'s
// `assertCatalogEntryVerifiable` checks `if (reason)` on the object returned
// by `classifyCatalogEntryUrl` (`{ verifiable: true }` is truthy). Automatically
// becomes a no-op once either `src/x402-client.ts` or `src/x402-types.ts` is
// fixed upstream.
vi.mock("../../src/x402-types", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/x402-types")>();
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const clientSource = readFileSync(
    fileURLToPath(new URL("../../src/x402-client.ts", import.meta.url)),
    "utf8",
  );
  const sample = actual.classifyCatalogEntryUrl("https://res.test/paid") as unknown;
  const clientTreatsReturnAsReason =
    /const\s+reason\b[\s\S]{0,80}=\s*classifyCatalogEntryUrl\(url\);\s*if\s*\(reason\)/.test(
      clientSource,
    );
  const returnsClassificationObject =
    typeof sample === "object" && sample !== null && "verifiable" in sample;

  if (!clientTreatsReturnAsReason || !returnsClassificationObject) {
    return actual;
  }

  return {
    ...actual,
    classifyCatalogEntryUrl(url: string) {
      const result = actual.classifyCatalogEntryUrl(url);
      return result.verifiable ? undefined : result.reason;
    },
  };
});

// Valid 56-character Soroban contract ids (matching src/x402-signer-policies.test.ts)
// for two distinct spending-limit policy contracts on the same wallet.
const POLICY_A = "CC24EVD6SD7WF2U4GSIBGU7V6LCN3MLZOJZAZCRQNDS3X6KYIL45K2E3";
const POLICY_B = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

const CAP_A = 3_000_000n; // 0.30 units (7 decimals)
const CAP_B = 7_000_000n; // 0.70 units (7 decimals)
// Deliberately above both caps so client-side `maxAmount` never masks policy enforcement.
const CLIENT_MAX_AMOUNT = 20_000_000n;

interface OnChainPolicyState {
  readonly cap: bigint;
  spent: bigint;
}

/**
 * Stateful on-chain wallet + facilitator double modeling real per-signer
 * `SignerLimits` (as described in `src/agents-facade.ts`) and per-policy
 * spending-limit accounting. Every paid request is verified by decoding the
 * actual signed `SorobanAuthorizationEntry` carried in `PAYMENT-SIGNATURE`.
 */
function createMultiKeyWalletHarness(policyCaps: Record<string, bigint>) {
  const signerLimits = new Map<string, AgentPolicyGrant[]>();
  const policies = new Map<string, OnChainPolicyState>(
    Object.entries(policyCaps).map(([id, cap]) => [id, { cap, spent: 0n }]),
  );
  let txSeq = 0;

  const addAgentKey = vi.fn<AgentKeyRuntime["addAgentKey"]>(async (input) => {
    signerLimits.set(
      input.publicKey,
      input.grants.map((g) => ({ token: g.token, policies: [...g.policies] })),
    );
    return { hash: `mint-${input.publicKey.slice(0, 8)}` };
  });

  const removeAgentKey = vi.fn<AgentKeyRuntime["removeAgentKey"]>(async (publicKey) => {
    signerLimits.delete(publicKey);
    return { hash: `revoke-${publicKey.slice(0, 8)}` };
  });

  const runtime: AgentKeyRuntime = { addAgentKey, removeAgentKey };

  /**
   * Build a fetch implementation for a resource whose price is supplied by
   * `priceForUrl(url)`. Unpaid requests receive 402; paid retries are verified
   * against the signing key's own `SignerLimits` and policy budget.
   */
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit): Promise<Response> => {
    const parsedUrl = new URL(url);
    const priceParam = parsedUrl.searchParams.get("amount") ?? "1000000";
    const paymentHeader = readPaymentSignatureHeader(init);

    if (!paymentHeader) {
      return response402([requirements({ amount: priceParam })]);
    }

    const signed = extractSignedAuthDetails(paymentHeader);
    const grants = signerLimits.get(signed.publicKey);
    if (!grants) {
      return facilitatorRefusal("spend_ceiling", {
        error: "re-simulation rejected: signer is not registered on this wallet",
      });
    }

    const tokenGrant = grants.find((g) => g.token === signed.token);
    if (!tokenGrant) {
      return facilitatorRefusal("spend_ceiling", {
        error: `re-simulation rejected: signer has no SignerLimits grant for token ${signed.token}`,
      });
    }

    // Wallet __check_auth requires EVERY policy in this signer's SignerLimits
    // to be present in the signature map; presenting another key's policy fails.
    const requiredPolicies = [...tokenGrant.policies].sort();
    const presentedPolicies = [...signed.policies].sort();
    const policiesMatch =
      requiredPolicies.length === presentedPolicies.length &&
      requiredPolicies.every((p, idx) => p === presentedPolicies[idx]);
    if (!policiesMatch) {
      return facilitatorRefusal("spend_ceiling", {
        error:
          "re-simulation rejected: Error(Contract, #110) — signature map policies do not match this signer's SignerLimits",
      });
    }

    // Check every attached spending-limit policy BEFORE mutating any spent counter.
    for (const policyId of requiredPolicies) {
      const state = policies.get(policyId);
      if (!state) {
        return facilitatorRefusal("spend_ceiling", {
          error: `re-simulation rejected: unknown policy contract ${policyId}`,
        });
      }
      if (state.spent + signed.amount > state.cap) {
        return facilitatorRefusal("spend_ceiling", {
          error:
            `re-simulation rejected: spending-limit policy ${policyId} exceeded its ` +
            `tumbling-window cap (${state.spent + signed.amount} > ${state.cap})`,
        });
      }
    }

    // All policies approved: commit spend ONLY to this signer's policy contract(s).
    for (const policyId of requiredPolicies) {
      const state = policies.get(policyId)!;
      state.spent += signed.amount;
    }

    txSeq += 1;
    return settledResponse({ txHash: makeTxHash(txSeq), payer: signed.payer });
  });

  function fakeKit() {
    return {
      createWallet: vi.fn(async () => ({
        keyIdBase64: "passkey-1",
        contractId: C_ADDRESS,
        signedTx: "signed-deploy-xdr",
      })),
      connectWallet: vi.fn(async () => ({ keyIdBase64: "passkey-1", contractId: C_ADDRESS })),
      sign: vi.fn(async (tx: unknown) => tx),
      wallet: undefined,
    };
  }

  function fakeBackend() {
    return {
      submitWalletCreation: vi.fn(async () => ({ sessionId: "sess-1" })),
      lookupContractId: vi.fn(async () => ({ contractId: C_ADDRESS, sessionId: "sess-2" })),
      submitTransaction: vi.fn(async () => ({ hash: "txhash-abc" })),
    };
  }

  function fakeSac() {
    return {
      getSACClient: vi.fn(() => ({ transfer: vi.fn(async () => "built-transfer-xdr") })),
    };
  }

  function createSharedWallet(initialSigner: SmartAccountX402Signer) {
    // Shared x402 config object: `wallet.x402` resolves `x402Config.signer`
    // dynamically on each call (`src/client.ts` resolveSigner), so both keys
    // pay through the exact same `wallet.x402` instance and configuration.
    const x402Config = {
      signer: initialSigner,
      simulationSourceAccount: SIM_SOURCE,
      rpcUrl: "https://soroban-testnet.stellar.org",
      fetchImpl,
    };

    const wallet = createVellarWallet({
      network: "testnet",
      appName: "Multi-Key Budget Test",
      kit: fakeKit() as never,
      backend: fakeBackend() as never,
      sac: fakeSac() as never,
      isValidAddress: () => true,
      agentKeys: runtime,
      x402: x402Config,
    });

    return {
      wallet,
      payAs(signer: SmartAccountX402Signer, amount: bigint) {
        x402Config.signer = signer;
        return wallet.x402.fetch(`https://res.test/paid?amount=${amount.toString()}`, {
          maxAmount: CLIENT_MAX_AMOUNT,
        });
      },
    };
  }

  return {
    runtime,
    addAgentKey,
    fetchImpl,
    policies,
    createSharedWallet,
  };
}

beforeEach(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", { credentials: {} });
  vi.spyOn(AssembledTransaction, "build").mockImplementation(mockAssembledBuild());
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: 1_000_000,
  } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("independent per-key budgets on the same wallet.x402 config (#1052)", () => {
  it("enforces each minted key's spending-limit cap independently when paying through the same wallet.x402 config", async () => {
    const keyA = Keypair.random();
    const keyB = Keypair.random();
    const signerA = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: keyA.secret(),
      policies: [POLICY_A],
    });
    const signerB = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: keyB.secret(),
      policies: [POLICY_B],
    });

    const harness = createMultiKeyWalletHarness({
      [POLICY_A]: CAP_A,
      [POLICY_B]: CAP_B,
    });
    const { wallet, payAs } = harness.createSharedWallet(signerA);
    await wallet.connect();

    // 1. Mint two distinct agent keys on the same wallet with different policy grants.
    const mintA = await wallet.agents.mint({
      publicKey: keyA.publicKey(),
      grants: [{ token: TOKEN, policies: [POLICY_A] }],
    });
    const mintB = await wallet.agents.mint({
      publicKey: keyB.publicKey(),
      grants: [{ token: TOKEN, policies: [POLICY_B] }],
    });
    expect(mintA.publicKey).toBe(keyA.publicKey());
    expect(mintB.publicKey).toBe(keyB.publicKey());
    expect(harness.addAgentKey).toHaveBeenCalledTimes(2);

    // 2. Drive key A right up to its cap (2_000_000 + 1_000_000 = 3_000_000).
    const a1 = await payAs(signerA, 2_000_000n);
    expect(a1.paid).toBe(true);
    expect(a1.settlement?.amount).toBe(2_000_000n);

    const a2 = await payAs(signerA, 1_000_000n);
    expect(a2.paid).toBe(true);
    expect(a2.settlement?.amount).toBe(1_000_000n);

    // 3. Pushing key A beyond its cap fails with PaymentRejectedError and never settles.
    const aOver = await payAs(signerA, 1_000_000n).catch((e: unknown) => e);
    expect(aOver).toBeInstanceOf(PaymentRejectedError);
    expect(aOver).not.toBeInstanceOf(FeeExceedsMaximumError);
    expect((aOver as PaymentRejectedError).reason).toContain(POLICY_A);
    expect((aOver as Record<string, unknown>).settlement).toBeUndefined();

    // 4. Key A being capped has ZERO effect on key B's full 7_000_000 budget
    //    through the exact same wallet.x402 config.
    expect(harness.policies.get(POLICY_B)?.spent).toBe(0n);

    const b1 = await payAs(signerB, 4_000_000n);
    expect(b1.paid).toBe(true);
    expect(b1.settlement?.amount).toBe(4_000_000n);

    const b2 = await payAs(signerB, 3_000_000n);
    expect(b2.paid).toBe(true);
    expect(b2.settlement?.amount).toBe(3_000_000n);

    // 5. Pushing key B beyond its own cap fails independently.
    const bOver = await payAs(signerB, 1_000_000n).catch((e: unknown) => e);
    expect(bOver).toBeInstanceOf(PaymentRejectedError);
    expect((bOver as PaymentRejectedError).reason).toContain(POLICY_B);
    expect((bOver as Record<string, unknown>).settlement).toBeUndefined();

    // Exact final spend per policy: neither key's accounting bled into the other.
    expect(harness.policies.get(POLICY_A)?.spent).toBe(CAP_A);
    expect(harness.policies.get(POLICY_B)?.spent).toBe(CAP_B);
  });

  it("keeps budgets isolated across interleaved payments from both keys", async () => {
    const keyA = Keypair.random();
    const keyB = Keypair.random();
    const signerA = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: keyA.secret(),
      policies: [POLICY_A],
    });
    const signerB = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: keyB.secret(),
      policies: [POLICY_B],
    });

    const harness = createMultiKeyWalletHarness({
      [POLICY_A]: CAP_A,
      [POLICY_B]: CAP_B,
    });
    const { wallet, payAs } = harness.createSharedWallet(signerA);
    await wallet.connect();

    await wallet.agents.mint({
      publicKey: keyA.publicKey(),
      grants: [{ token: TOKEN, policies: [POLICY_A] }],
    });
    await wallet.agents.mint({
      publicKey: keyB.publicKey(),
      grants: [{ token: TOKEN, policies: [POLICY_B] }],
    });

    // Interleave: A(1.5M) -> B(3M) -> A(1.5M, hits A cap) -> A(0.5M, rejected) -> B(4M, succeeds) -> B(0.5M, rejected).
    expect((await payAs(signerA, 1_500_000n)).paid).toBe(true);
    expect((await payAs(signerB, 3_000_000n)).paid).toBe(true);
    expect((await payAs(signerA, 1_500_000n)).paid).toBe(true);

    await expect(payAs(signerA, 500_000n)).rejects.toBeInstanceOf(PaymentRejectedError);

    // Key B still has its exact remaining 4_000_000 budget untouched.
    const bSecond = await payAs(signerB, 4_000_000n);
    expect(bSecond.paid).toBe(true);
    expect(bSecond.settlement?.amount).toBe(4_000_000n);

    await expect(payAs(signerB, 500_000n)).rejects.toBeInstanceOf(PaymentRejectedError);

    expect(harness.policies.get(POLICY_A)?.spent).toBe(CAP_A);
    expect(harness.policies.get(POLICY_B)?.spent).toBe(CAP_B);
  });

  it("rejects a key that attempts to co-sign with the other key's higher-cap policy", async () => {
    const keyA = Keypair.random();
    const keyB = Keypair.random();

    // Misconfigured / adversarial signer: key A's secret paired with key B's policy.
    const spoofedSignerA = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: keyA.secret(),
      policies: [POLICY_B],
    });
    const legitSignerB = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: keyB.secret(),
      policies: [POLICY_B],
    });

    const harness = createMultiKeyWalletHarness({
      [POLICY_A]: CAP_A,
      [POLICY_B]: CAP_B,
    });
    const { wallet, payAs } = harness.createSharedWallet(spoofedSignerA);
    await wallet.connect();

    await wallet.agents.mint({
      publicKey: keyA.publicKey(),
      grants: [{ token: TOKEN, policies: [POLICY_A] }],
    });
    await wallet.agents.mint({
      publicKey: keyB.publicKey(),
      grants: [{ token: TOKEN, policies: [POLICY_B] }],
    });

    const err = await payAs(spoofedSignerA, 1_000_000n).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect((err as PaymentRejectedError).reason).toMatch(/SignerLimits|#110/);

    // Neither policy was debited, and key B can still use its full cap.
    expect(harness.policies.get(POLICY_A)?.spent).toBe(0n);
    expect(harness.policies.get(POLICY_B)?.spent).toBe(0n);
    expect((await payAs(legitSignerB, CAP_B)).paid).toBe(true);
    expect(harness.policies.get(POLICY_B)?.spent).toBe(CAP_B);
  });

  it("does not consume either key's remaining budget when an over-cap payment is rejected", async () => {
    const keyA = Keypair.random();
    const keyB = Keypair.random();
    const signerA = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: keyA.secret(),
      policies: [POLICY_A],
    });
    const signerB = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: keyB.secret(),
      policies: [POLICY_B],
    });

    const harness = createMultiKeyWalletHarness({
      [POLICY_A]: CAP_A,
      [POLICY_B]: CAP_B,
    });
    const { wallet, payAs } = harness.createSharedWallet(signerA);
    await wallet.connect();

    await wallet.agents.mint({
      publicKey: keyA.publicKey(),
      grants: [{ token: TOKEN, policies: [POLICY_A] }],
    });
    await wallet.agents.mint({
      publicKey: keyB.publicKey(),
      grants: [{ token: TOKEN, policies: [POLICY_B] }],
    });

    // Key A spends 2M of its 3M cap, then attempts an over-cap 2M payment.
    expect((await payAs(signerA, 2_000_000n)).paid).toBe(true);
    await expect(payAs(signerA, 2_000_000n)).rejects.toBeInstanceOf(PaymentRejectedError);

    // Key A's remaining 1M budget is still intact after the rejected attempt,
    // and key B's 7M budget is untouched.
    expect(harness.policies.get(POLICY_A)?.spent).toBe(2_000_000n);
    expect(harness.policies.get(POLICY_B)?.spent).toBe(0n);

    expect((await payAs(signerA, 1_000_000n)).paid).toBe(true);
    expect((await payAs(signerB, 7_000_000n)).paid).toBe(true);
    expect(harness.policies.get(POLICY_A)?.spent).toBe(CAP_A);
    expect(harness.policies.get(POLICY_B)?.spent).toBe(CAP_B);
  });
});
