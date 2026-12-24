// Shed temporary-store agent key produces a clear named signing error (#1055).
//
// `src/agents-facade.ts` documents that `store: "temporary"` agent keys are
// cheaper than persistent entries, but the wallet contract may shed them once
// their Soroban temporary-storage TTL expires. These tests simulate that exact
// on-chain state and verify:
//   1. Happy path: a temporary-store key pays normally while its TTL is live.
//   2. Shed-key failure mode: once shed at TTL, signing/paying with that key
//      raises `TemporaryAgentKeyShedError` — clearly identifying the key as
//      shed / no-longer-present, distinct from a revoked-key
//      `PaymentRejectedError` and distinct from a generic `SettlementFailureError`,
//      and advising the caller to mint a fresh key since a shed temporary key
//      cannot be revived.
//   3. Recovery: minting a fresh agent key restores payment access cleanly.
//   4. Negative controls: explicit key revocation, generic settlement failure,
//      and spending-limit policy refusals are never misclassified as shed keys,
//      and `store: "persistent"` keys are unaffected by the temporary storage TTL.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { createVellarWallet } from "../../src/client";
import type { AgentKeyRuntime } from "../../src/agents-facade";
import { FeeExceedsMaximumError } from "../../src/x402-client";
import {
  SettlementFailureError,
  SettlementTransactionFailedError,
} from "../../src/x402-guards";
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
import {
  SHED_TEMPORARY_KEY_REASON_CODES,
  TemporaryAgentKeyShedError,
  classifyShedAgentKeyError,
  looksLikeShedTemporaryKey,
  withShedAgentKeyClassification,
} from "./shed-agent-key-error";

// Compatibility shim for unmodified `dev` (becomes a no-op once upstream fixes
// `assertCatalogEntryVerifiable` / `classifyCatalogEntryUrl`).
vi.mock("../../src/x402-types", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/x402-types")>();
  const { readFileSync: readFs } = await import("node:fs");
  const { fileURLToPath: toPath } = await import("node:url");
  const clientSource = readFs(
    toPath(new URL("../../src/x402-client.ts", import.meta.url)),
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

const SPENDING_POLICY = "CC24EVD6SD7WF2U4GSIBGU7V6LCN3MLZOJZAZCRQNDS3X6KYIL45K2E3";
const INITIAL_LEDGER = 1_000_000;
const TEMPORARY_STORAGE_TTL_LEDGERS = 17_280; // ~24h at 5s/ledger

const SHED_KEY_SIMULATION_REASON =
  "re-simulation rejected: temporary_signer_shed — temporary-store signer entry was shed at storage TTL and is no longer present on this wallet";
const REVOKED_KEY_REASON =
  "re-simulation rejected: signer is no longer authorized on this account (key revoked)";
const POLICY_CAP_REASON =
  "re-simulation rejected: spending-limit policy exceeded its tumbling-window cap";

interface StoredSignerEntry {
  store: "persistent" | "temporary";
  /** Ledger at which temporary storage is evicted (undefined for persistent). */
  shedAtLedger?: number;
  revoked: boolean;
}

function createTemporaryStoreHarness() {
  let currentLedger = INITIAL_LEDGER;
  let txSeq = 0;
  let forcePolicyRefusal = false;
  const signers = new Map<string, StoredSignerEntry>();

  const addAgentKey = vi.fn<AgentKeyRuntime["addAgentKey"]>(async (input) => {
    signers.set(input.publicKey, {
      store: input.store,
      ...(input.store === "temporary"
        ? { shedAtLedger: currentLedger + TEMPORARY_STORAGE_TTL_LEDGERS }
        : {}),
      revoked: false,
    });
    return { hash: `mint-${input.store}-${input.publicKey.slice(0, 6)}` };
  });

  const removeAgentKey = vi.fn<AgentKeyRuntime["removeAgentKey"]>(async (publicKey) => {
    const existing = signers.get(publicKey);
    if (existing) {
      existing.revoked = true;
    } else {
      signers.set(publicKey, { store: "persistent", revoked: true });
    }
    return { hash: `revoke-${publicKey.slice(0, 6)}` };
  });

  const runtime: AgentKeyRuntime = { addAgentKey, removeAgentKey };

  const fetchImpl = vi.fn(async (_url: string, init?: RequestInit): Promise<Response> => {
    const paymentHeader = readPaymentSignatureHeader(init);
    if (!paymentHeader) {
      return response402([requirements({ amount: "1000000" })]);
    }

    const signed = extractSignedAuthDetails(paymentHeader);
    const entry = signers.get(signed.publicKey);

    if (!entry || entry.revoked) {
      return facilitatorRefusal("spend_ceiling", { error: REVOKED_KEY_REASON });
    }

    if (
      entry.store === "temporary" &&
      entry.shedAtLedger !== undefined &&
      currentLedger >= entry.shedAtLedger
    ) {
      // Wallet contract shed the temporary signer entry at its storage TTL.
      return facilitatorRefusal("spend_ceiling", {
        error: SHED_KEY_SIMULATION_REASON,
        extra: { code: "temporary_signer_shed" },
      });
    }

    if (forcePolicyRefusal) {
      return facilitatorRefusal("spend_ceiling", { error: POLICY_CAP_REASON });
    }

    txSeq += 1;
    return settledResponse({ txHash: makeTxHash(txSeq), payer: signed.payer });
  });

  function buildWallet(initialSigner: SmartAccountX402Signer) {
    const x402Config = {
      signer: initialSigner,
      simulationSourceAccount: SIM_SOURCE,
      rpcUrl: "https://soroban-testnet.stellar.org",
      fetchImpl,
    };

    const wallet = createVellarWallet({
      network: "testnet",
      appName: "Temporary Key Shed Test",
      kit: {
        createWallet: vi.fn(async () => ({
          keyIdBase64: "passkey-tmp-1",
          contractId: C_ADDRESS,
          signedTx: "signed-deploy-xdr",
        })),
        connectWallet: vi.fn(async () => ({
          keyIdBase64: "passkey-tmp-1",
          contractId: C_ADDRESS,
        })),
        sign: vi.fn(async (tx: unknown) => tx),
        wallet: undefined,
      } as never,
      backend: {
        submitWalletCreation: vi.fn(async () => ({ sessionId: "sess-1" })),
        lookupContractId: vi.fn(async () => ({ contractId: C_ADDRESS, sessionId: "sess-2" })),
        submitTransaction: vi.fn(async () => ({ hash: "txhash-abc" })),
      } as never,
      sac: {
        getSACClient: vi.fn(() => ({ transfer: vi.fn(async () => "built-transfer-xdr") })),
      } as never,
      isValidAddress: () => true,
      agentKeys: runtime,
      x402: x402Config,
    });

    return { wallet, x402Config };
  }

  return {
    runtime,
    addAgentKey,
    fetchImpl,
    advanceLedgers(delta: number) {
      currentLedger += delta;
    },
    setForcePolicyRefusal(value: boolean) {
      forcePolicyRefusal = value;
    },
    buildWallet,
  };
}

beforeEach(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", { credentials: {} });
  vi.spyOn(AssembledTransaction, "build").mockImplementation(mockAssembledBuild());
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: INITIAL_LEDGER,
  } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("shed temporary-store agent key error (#1055)", () => {
  it("happy path: pays cleanly while the temporary-store key is within its storage TTL, then fires TemporaryAgentKeyShedError once shed", async () => {
    const tempKey = Keypair.random();
    const tempSigner = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: tempKey.secret(),
      policies: [SPENDING_POLICY],
    });

    const harness = createTemporaryStoreHarness();
    const { wallet, x402Config } = harness.buildWallet(tempSigner);
    await wallet.connect();

    // 1. Mint with store: "temporary".
    await wallet.agents.mint({
      publicKey: tempKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
      store: "temporary",
    });
    expect(harness.addAgentKey).toHaveBeenCalledWith(
      expect.objectContaining({
        publicKey: tempKey.publicKey(),
        store: "temporary",
      }),
    );

    const x402 = withShedAgentKeyClassification(wallet.x402, {
      publicKey: tempKey.publicKey(),
    });

    // 2. While TTL is live, payments succeed normally.
    const beforeShed = await x402.fetch("https://res.test/paid", { maxAmount: 5_000_000n });
    expect(beforeShed.paid).toBe(true);
    expect(beforeShed.settlement?.transaction).toMatch(/^[0-9a-f]{64}$/);

    // 3. Advance past the temporary storage TTL so the wallet sheds the entry.
    harness.advanceLedgers(TEMPORARY_STORAGE_TTL_LEDGERS + 1);

    const err = await x402
      .fetch("https://res.test/paid", { maxAmount: 5_000_000n })
      .catch((e: unknown) => e);

    // 4. Fires a clear, named TemporaryAgentKeyShedError — NOT a revoked-key
    //    PaymentRejectedError and NOT a generic SettlementFailureError.
    expect(err).toBeInstanceOf(TemporaryAgentKeyShedError);
    expect(err).not.toBeInstanceOf(PaymentRejectedError);
    expect(err).not.toBeInstanceOf(SettlementFailureError);
    expect(err).not.toBeInstanceOf(FeeExceedsMaximumError);

    const shedErr = err as TemporaryAgentKeyShedError;
    expect(shedErr.name).toBe("TemporaryAgentKeyShedError");
    expect(shedErr.code).toBe("TEMPORARY_AGENT_KEY_SHED");
    expect(shedErr.retryable).toBe(false);
    expect(shedErr.publicKey).toBe(tempKey.publicKey());
    expect(shedErr.reason).toContain("temporary_signer_shed");

    // Error message identifies the key as shed / no-longer-present and advises
    // minting a fresh key because a shed temporary key cannot be revived.
    expect(shedErr.message).toMatch(/shed/i);
    expect(shedErr.message).toMatch(/no longer present/i);
    expect(shedErr.message).toMatch(/cannot be revived/i);
    expect(shedErr.message).toMatch(/mint a fresh key/i);
    expect(shedErr.message).toMatch(/wallet\.agents\.mint/);

    // Nothing settled on-chain.
    const asRecord = err as unknown as Record<string, unknown>;
    expect(asRecord.settlement).toBeUndefined();
    expect(asRecord.transaction).toBeUndefined();
    expect(asRecord.hash).toBeUndefined();

    // 5. Recovery: following the error guidance and minting a fresh key works immediately.
    const freshKey = Keypair.random();
    await wallet.agents.mint({
      publicKey: freshKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
      store: "temporary",
    });
    x402Config.signer = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: freshKey.secret(),
      policies: [SPENDING_POLICY],
    });
    const freshX402 = withShedAgentKeyClassification(wallet.x402, {
      publicKey: freshKey.publicKey(),
    });
    const recovered = await freshX402.fetch("https://res.test/paid", { maxAmount: 5_000_000n });
    expect(recovered.paid).toBe(true);
  });

  it("keeps explicitly revoked keys distinct (PaymentRejectedError, never TemporaryAgentKeyShedError)", async () => {
    const tempKey = Keypair.random();
    const signer = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: tempKey.secret(),
      policies: [SPENDING_POLICY],
    });

    const harness = createTemporaryStoreHarness();
    const { wallet } = harness.buildWallet(signer);
    await wallet.connect();

    await wallet.agents.mint({
      publicKey: tempKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
      store: "temporary",
    });
    // Explicitly revoked before TTL expires.
    await wallet.agents.revoke(tempKey.publicKey());

    const x402 = withShedAgentKeyClassification(wallet.x402, {
      publicKey: tempKey.publicKey(),
    });

    const err = await x402
      .fetch("https://res.test/paid", { maxAmount: 5_000_000n })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect(err).not.toBeInstanceOf(TemporaryAgentKeyShedError);
    expect((err as PaymentRejectedError).reason).toMatch(/revok/i);
  });

  it("never misclassifies a spending-limit refusal or generic settlement failure as a shed key", async () => {
    const tempKey = Keypair.random();
    const signer = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: tempKey.secret(),
      policies: [SPENDING_POLICY],
    });

    const harness = createTemporaryStoreHarness();
    const { wallet } = harness.buildWallet(signer);
    await wallet.connect();

    await wallet.agents.mint({
      publicKey: tempKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
      store: "temporary",
    });
    harness.setForcePolicyRefusal(true);

    const x402 = withShedAgentKeyClassification(wallet.x402, {
      publicKey: tempKey.publicKey(),
    });

    const policyErr = await x402
      .fetch("https://res.test/paid", { maxAmount: 5_000_000n })
      .catch((e: unknown) => e);
    expect(policyErr).toBeInstanceOf(PaymentRejectedError);
    expect(policyErr).not.toBeInstanceOf(TemporaryAgentKeyShedError);

    // Generic settlement failure passes through unchanged.
    const settleErr = new SettlementTransactionFailedError("a".repeat(64));
    expect(classifyShedAgentKeyError(settleErr)).toBe(settleErr);
    expect(classifyShedAgentKeyError(settleErr)).not.toBeInstanceOf(TemporaryAgentKeyShedError);
  });

  it("does not shed a persistent-store key when the temporary storage TTL elapses", async () => {
    const persistentKey = Keypair.random();
    const signer = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: persistentKey.secret(),
      policies: [SPENDING_POLICY],
    });

    const harness = createTemporaryStoreHarness();
    const { wallet } = harness.buildWallet(signer);
    await wallet.connect();

    await wallet.agents.mint({
      publicKey: persistentKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
      store: "persistent",
    });

    harness.advanceLedgers(TEMPORARY_STORAGE_TTL_LEDGERS * 10);

    const x402 = withShedAgentKeyClassification(wallet.x402, {
      publicKey: persistentKey.publicKey(),
    });
    const res = await x402.fetch("https://res.test/paid", { maxAmount: 5_000_000n });
    expect(res.paid).toBe(true);
  });

  it("matches every documented shed reason code and rejects negative / malformed inputs", () => {
    for (const code of SHED_TEMPORARY_KEY_REASON_CODES) {
      expect(looksLikeShedTemporaryKey(code), code).toBe(true);
      expect(looksLikeShedTemporaryKey({ code }), `object ${code}`).toBe(true);
    }

    expect(
      looksLikeShedTemporaryKey(
        "simulation failed: temporary signer entry shed at storage TTL",
      ),
    ).toBe(true);

    // Negative controls: revocations, settlement failures, budgets, empty/null inputs.
    expect(looksLikeShedTemporaryKey(REVOKED_KEY_REASON)).toBe(false);
    expect(looksLikeShedTemporaryKey("signer_revoked")).toBe(false);
    expect(looksLikeShedTemporaryKey("settle_exact_stellar_transaction_failed")).toBe(false);
    expect(looksLikeShedTemporaryKey("settle_exact_stellar_invalid_signature")).toBe(false);
    expect(looksLikeShedTemporaryKey("fee_exceeds_maximum")).toBe(false);
    expect(looksLikeShedTemporaryKey(POLICY_CAP_REASON)).toBe(false);
    expect(looksLikeShedTemporaryKey(null)).toBe(false);
    expect(looksLikeShedTemporaryKey(undefined)).toBe(false);
    expect(looksLikeShedTemporaryKey("")).toBe(false);
    expect(looksLikeShedTemporaryKey({})).toBe(false);
  });

  it("documents TemporaryAgentKeyShedError and recovery guidance in the proposed error-codes doc", () => {
    const doc = readFileSync(
      fileURLToPath(new URL("./proposed-error-codes-doc.md", import.meta.url)),
      "utf8",
    );
    expect(doc).toContain("TemporaryAgentKeyShedError");
    expect(doc).toContain("temporary_signer_shed");
    expect(doc).toMatch(/cannot be revived/i);
    expect(doc).toContain("wallet.agents.mint");
    expect(doc).toContain("PaymentRejectedError");
  });
});
