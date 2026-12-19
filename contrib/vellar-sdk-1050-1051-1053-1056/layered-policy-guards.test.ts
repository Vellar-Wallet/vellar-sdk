// Issue #1053: Unit tests proving how client-side `maxAmount` interacts with
// multiple stacked on-chain co-signing policies (`spending-limit` +
// `verified-only`) on one agent key, plus doc completeness checks.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { createVellarWallet } from "../../src/client";
import { base64ToUtf8 } from "../../src/x402-guards";
import {
  DisallowedAssetError,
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
  VERIFIED_ONLY_POLICY,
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

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");

const CLIENT_MAX_AMOUNT = 2_000_000n; // 0.20 USDC per request (Layer 1)
const WINDOW_CAP = 100_000_000n; // 10.00 USDC per 24h window (Layer 2b)

interface SimulatedChainState {
  /** Cumulative USDC already spent in the current tumbling window. */
  spentInWindow: bigint;
  /** Whether the target resource/contract is attested in AttestationRegistry. */
  targetAttested: boolean;
  /** Latest signed auth entry XDR captured by the signer spy. */
  lastSignedEntryXdr?: string;
}

/**
 * Models the wallet's on-chain `__check_auth` evaluation during facilitator
 * re-simulation across Layer 2a (SignerLimits + complete signature map),
 * Layer 2b (spending-limit policy), and Layer 2c (verified-only policy).
 */
function layeredFacilitatorFetch(opts: {
  requiredToken: string;
  requiredAmount: bigint;
  agentPublicKey: string;
  activeGrants: ReturnType<typeof createMockAgentKeyRuntime>["active"];
  state: SimulatedChainState;
}) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const sigHeader = headers["PAYMENT-SIGNATURE"];

    if (!sigHeader) {
      return response402([
        requirements({
          asset: opts.requiredToken,
          amount: opts.requiredAmount.toString(),
        }),
      ]);
    }

    const decoded = JSON.parse(base64ToUtf8(sigHeader)) as {
      accepted: { asset: string; amount: string };
    };
    const amount = BigInt(decoded.accepted.amount);
    const record = opts.activeGrants.get(opts.agentPublicKey);
    const grant = record?.grants.find((g) => g.token === decoded.accepted.asset);

    // Layer 2a-i: token must be in the key's SignerLimits.
    if (!grant) {
      return facilitatorRefusal("spend_ceiling", {
        error: `Error(Contract, #110): token ${decoded.accepted.asset} not in agent key SignerLimits`,
      });
    }

    // Layer 2a-ii: signature map must include EVERY required policy co-signer.
    const signedPolicies = new Set(
      opts.state.lastSignedEntryXdr
        ? inspectSignatureMap(opts.state.lastSignedEntryXdr).policyAddresses
        : [],
    );
    const missingPolicies = grant.policies.filter((p) => !signedPolicies.has(p));
    if (missingPolicies.length > 0) {
      return facilitatorRefusal("spend_ceiling", {
        error:
          `Error(Contract, #110): [wallet] signature map missing required policy co-signer(s): ` +
          `${missingPolicies.join(", ")}`,
      });
    }

    // Layer 2b: spending-limit policy (co-signer 1).
    if (grant.policies.includes(SPENDING_LIMIT_POLICY)) {
      if (opts.state.spentInWindow + amount > WINDOW_CAP) {
        return facilitatorRefusal("spend_ceiling", {
          error:
            `Error(Contract, #110): [wallet] contract try_call failed: policy__() -> ` +
            `${SPENDING_LIMIT_POLICY}: spending-limit policy exceeded tumbling-window cap`,
        });
      }
    }

    // Layer 2c: verified-only policy (co-signer 2).
    if (grant.policies.includes(VERIFIED_ONLY_POLICY)) {
      if (!opts.state.targetAttested) {
        return facilitatorRefusal("spend_ceiling", {
          error:
            `Error(Contract, #110): [wallet] contract try_call failed: policy__() -> ` +
            `${VERIFIED_ONLY_POLICY}: verified-only policy rejected unattested contract (AttestationRegistry)`,
        });
      }
    }

    // All layers passed -> settle and advance cumulative spend.
    opts.state.spentInWindow += amount;
    return responseSettled200({
      body: { settled: true },
      transaction: SETTLED_TX_HASH,
      payer: WALLET_ADDRESS,
    });
  });
}

function buildWallet(opts: {
  agentKeys: ReturnType<typeof createMockAgentKeyRuntime>["runtime"];
  signer: SmartAccountX402Signer;
  fetchImpl: ReturnType<typeof layeredFacilitatorFetch>;
}) {
  const { kit, backend, sac } = createMockWalletDeps(WALLET_ADDRESS);
  return createVellarWallet({
    network: "testnet",
    appName: "Layered Policy Test",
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
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: 2_100_000,
  } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function stubAssembledTx(amount: bigint) {
  vi.spyOn(AssembledTransaction, "build").mockImplementation((async (opts: { contractId: string }) => {
    const entry = unsignedTransferAuthEntry({
      wallet: WALLET_ADDRESS,
      token: opts.contractId,
      amount,
    });
    return {
      built: {
        operations: [{ auth: [entry] }],
        toXDR: () => `tx-${opts.contractId}-${amount.toString()}`,
      },
    };
  }) as never);
}

async function setupStackedKey(opts: {
  requiredToken?: string;
  requiredAmount: bigint;
  spentInWindow: bigint;
  targetAttested: boolean;
  signerPolicies?: readonly string[];
}) {
  const createSessionKeySigner = await resolveCreateSessionKeySigner();
  const agentKey = Keypair.random();
  const { runtime, active } = createMockAgentKeyRuntime();
  const state: SimulatedChainState = {
    spentInWindow: opts.spentInWindow,
    targetAttested: opts.targetAttested,
  };

  const baseSigner = createSessionKeySigner({
    address: WALLET_ADDRESS,
    secretKey: agentKey.secret(),
    policies: opts.signerPolicies ?? [SPENDING_LIMIT_POLICY, VERIFIED_ONLY_POLICY],
  });
  const signSpy = vi.fn(
    async (entryXdr: string, signOpts: { networkPassphrase: string; expirationLedger: number }) => {
      const signed = await baseSigner.signAuthEntry(entryXdr, signOpts);
      state.lastSignedEntryXdr = signed;
      return signed;
    },
  );
  const signer: SmartAccountX402Signer = {
    address: baseSigner.address,
    signAuthEntry: signSpy,
  };

  stubAssembledTx(opts.requiredAmount);
  const fetchImpl = layeredFacilitatorFetch({
    requiredToken: opts.requiredToken ?? USDC_TOKEN,
    requiredAmount: opts.requiredAmount,
    agentPublicKey: agentKey.publicKey(),
    activeGrants: active,
    state,
  });

  const wallet = buildWallet({ agentKeys: runtime, signer, fetchImpl });
  await wallet.connect();
  await wallet.agents.mint({
    publicKey: agentKey.publicKey(),
    grants: [
      {
        token: USDC_TOKEN,
        policies: [SPENDING_LIMIT_POLICY, VERIFIED_ONLY_POLICY],
      },
    ],
  });

  return { wallet, state, signSpy, fetchImpl, agentKey };
}

describe("layered maxAmount + stacked co-signing policies (#1053)", () => {
  it("scenario 1 (happy path): passes maxAmount, spending-limit, and verified-only and settles", async () => {
    const { wallet, state, signSpy, fetchImpl } = await setupStackedKey({
      requiredAmount: 1_000_000n, // 0.10 USDC
      spentInWindow: 30_000_000n, // 3.00 USDC already spent
      targetAttested: true,
    });

    const result = await wallet.x402.fetch("https://api.example.com/paid", {
      maxAmount: CLIENT_MAX_AMOUNT,
      allowedAssets: [USDC_TOKEN],
    });

    expect(result.paid).toBe(true);
    expect(result.settlement?.transaction).toBe(SETTLED_TX_HASH);
    expect(signSpy).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(state.spentInWindow).toBe(31_000_000n);

    // Signature map carries Ed25519 followed by BOTH co-signing policies.
    const map = inspectSignatureMap(state.lastSignedEntryXdr!);
    expect(map.keyVariants).toEqual(["Ed25519", "Policy", "Policy"]);
    expect(new Set(map.policyAddresses)).toEqual(
      new Set([SPENDING_LIMIT_POLICY, VERIFIED_ONLY_POLICY]),
    );
  });

  it("scenario 2 (Layer 1 rejection): rejects over maxAmount before signing", async () => {
    const { wallet, signSpy, fetchImpl } = await setupStackedKey({
      requiredAmount: 5_000_000n, // 0.50 USDC > 0.20 maxAmount (well under 10 USDC policy)
      spentInWindow: 0n,
      targetAttested: true,
    });

    await expect(
      wallet.x402.fetch("https://api.example.com/paid", {
        maxAmount: CLIENT_MAX_AMOUNT,
        allowedAssets: [USDC_TOKEN],
      }),
    ).rejects.toBeInstanceOf(MaxAmountExceededError);

    expect(signSpy).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("scenario 3 (Layer 2b rejection): passes maxAmount, rejected by spending-limit policy at re-simulation", async () => {
    const { wallet, state, signSpy, fetchImpl } = await setupStackedKey({
      requiredAmount: 1_000_000n, // 0.10 USDC <= 0.20 maxAmount
      spentInWindow: 99_500_000n, // 9.95 USDC spent -> 10.05 > 10.00 cap
      targetAttested: true,
    });

    const err = await wallet.x402
      .fetch("https://api.example.com/paid", {
        maxAmount: CLIENT_MAX_AMOUNT,
        allowedAssets: [USDC_TOKEN],
      })
      .catch((e: unknown) => e);

    expect(signSpy).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect((err as PaymentRejectedError).reason).toContain("policy__");
    expect((err as PaymentRejectedError).reason).toContain(SPENDING_LIMIT_POLICY);
    expect(state.spentInWindow).toBe(99_500_000n);
  });

  it("scenario 4 (compromised client raises maxAmount): on-chain spending-limit still blocks it", async () => {
    const { wallet, signSpy } = await setupStackedKey({
      requiredAmount: 150_000_000n, // 15.00 USDC > 10.00 window cap
      spentInWindow: 0n,
      targetAttested: true,
    });

    const err = await wallet.x402
      .fetch("https://api.example.com/paid", {
        maxAmount: 200_000_000n, // compromised process raised client guard to 20 USDC
      })
      .catch((e: unknown) => e);

    expect(signSpy).toHaveBeenCalledTimes(1);
    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect((err as PaymentRejectedError).reason).toContain(SPENDING_LIMIT_POLICY);
  });

  it("scenario 5 (Layer 2c rejection): passes maxAmount and spending-limit, rejected by verified-only policy", async () => {
    const { wallet, state, signSpy, fetchImpl } = await setupStackedKey({
      requiredAmount: 1_000_000n, // 0.10 USDC
      spentInWindow: 0n,
      targetAttested: false, // unattested / revoked contract
    });

    const err = await wallet.x402
      .fetch("https://api.example.com/paid", {
        maxAmount: CLIENT_MAX_AMOUNT,
        allowedAssets: [USDC_TOKEN],
      })
      .catch((e: unknown) => e);

    expect(signSpy).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect((err as PaymentRejectedError).reason).toContain("policy__");
    expect((err as PaymentRejectedError).reason).toContain(VERIFIED_ONLY_POLICY);
    expect(state.spentInWindow).toBe(0n);
  });

  it("scenario 6 (Layer 2a missing co-signer): omits one stacked policy -> #110 without policy__ frame", async () => {
    const { wallet, signSpy } = await setupStackedKey({
      requiredAmount: 1_000_000n,
      spentInWindow: 0n,
      targetAttested: true,
      // Signer forgot VERIFIED_ONLY_POLICY even though the mint requires both.
      signerPolicies: [SPENDING_LIMIT_POLICY],
    });

    const err = await wallet.x402
      .fetch("https://api.example.com/paid", {
        maxAmount: CLIENT_MAX_AMOUNT,
        allowedAssets: [USDC_TOKEN],
      })
      .catch((e: unknown) => e);

    expect(signSpy).toHaveBeenCalledTimes(1);
    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect((err as PaymentRejectedError).reason).toContain("Error(Contract, #110)");
    expect((err as PaymentRejectedError).reason).not.toContain("policy__");
  });

  it("scenario 7: non-granted token rejected by allowedAssets (Layer 1) or SignerLimits (Layer 2a)", async () => {
    const { wallet, signSpy } = await setupStackedKey({
      requiredToken: OTHER_TOKEN,
      requiredAmount: 1_000_000n,
      spentInWindow: 0n,
      targetAttested: true,
    });

    // With allowedAssets -> Layer 1 blocks pre-sign.
    await expect(
      wallet.x402.fetch("https://api.example.com/paid", {
        maxAmount: CLIENT_MAX_AMOUNT,
        allowedAssets: [USDC_TOKEN],
      }),
    ).rejects.toBeInstanceOf(DisallowedAssetError);
    expect(signSpy).not.toHaveBeenCalled();

    // Without allowedAssets -> Layer 2a rejects at re-simulation.
    const err = await wallet.x402
      .fetch("https://api.example.com/paid", {
        maxAmount: CLIENT_MAX_AMOUNT,
      })
      .catch((e: unknown) => e);
    expect(signSpy).toHaveBeenCalledTimes(1);
    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect((err as PaymentRejectedError).reason).toContain("SignerLimits");
  });
});

describe("layered-policy-guards.md documentation contract (#1053)", () => {
  const doc = readFileSync(resolve(here, "docs/layered-policy-guards.md"), "utf8");

  it("explains both the client-side maxAmount guard and stacked on-chain co-signing policies", () => {
    expect(doc).toContain("maxAmount");
    expect(doc).toContain("AgentPolicyGrant");
    expect(doc).toContain("SignerLimits");
    expect(doc).toContain("__check_auth");
    expect(doc).toContain("MaxAmountExceededError");
    expect(doc).toContain("PaymentRejectedError");
  });

  it("includes a concrete worked example stacking spending-limit and verified-only policies", () => {
    expect(doc).toContain("spendingLimitId");
    expect(doc).toContain("verifiedOnlyId");
    expect(doc).toContain("AttestationRegistry");
    expect(doc).toContain("Error(Contract, #110)");
    expect(doc).toContain("policy__");
  });

  it("cross-links spend-controls and matches the existing docs style", () => {
    expect(doc).toContain("./spend-controls.md");
    expect(doc).toContain("../architecture/spending-policies.md");
    expect(doc).toContain("../agent-tooling/agent-keys.md");

    // Existing source & doc targets referenced by #1053 exist on disk.
    const facade = readFileSync(resolve(repoRoot, "src/agents-facade.ts"), "utf8");
    const spendControls = readFileSync(
      resolve(repoRoot, "website/content/docs/buyers/spend-controls.md"),
      "utf8",
    );
    expect(facade).toContain("spendingLimitId, verifiedOnlyId");
    expect(spendControls).toContain("maxAmount");
  });
});
