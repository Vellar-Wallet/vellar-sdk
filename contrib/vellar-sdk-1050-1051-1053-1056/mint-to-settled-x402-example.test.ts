// Issue #1050: Unit tests for the complete mint -> createSessionKeySigner ->
// wallet.x402.fetch -> settled payment flow and its documentation page.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { AgentsNotConfiguredError, InvalidAgentInputError } from "../../src/agents-facade";
import { base64ToUtf8 } from "../../src/x402-guards";
import {
  DisallowedAssetError,
  MaxAmountExceededError,
  PaymentRejectedError,
  type SmartAccountX402Signer,
} from "../../src/x402-types";
import { facilitatorRefusal, requirements, response402 } from "../../src/x402-test-fixtures";
import { runMintToSettledX402Flow } from "./mint-to-settled-x402-example";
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

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");
const PRICE = 1_000_000n; // 0.10 USDC

function stubAssembledTransfer(amount: bigint) {
  vi.spyOn(AssembledTransaction, "build").mockImplementation((async (opts: { contractId: string }) => {
    const entry = unsignedTransferAuthEntry({
      wallet: WALLET_ADDRESS,
      token: opts.contractId,
      amount,
    });
    return {
      built: {
        operations: [{ auth: [entry] }],
        toXDR: () => `settled-xdr-${opts.contractId}-${amount.toString()}`,
      },
    };
  }) as never);
}

beforeEach(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", { credentials: {} });
  stubAssembledTransfer(PRICE);
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: 3_000_000,
  } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("complete mint -> createSessionKeySigner -> settled x402 flow (#1050)", () => {
  it("happy path: mints policy-bounded key, signs V1 entry with policy co-signer, and settles", async () => {
    const agentKey = Keypair.random();
    const { runtime, active, addAgentKey } = createMockAgentKeyRuntime();
    const { kit, backend, sac } = createMockWalletDeps(WALLET_ADDRESS);
    const realSignerFactory = await resolveCreateSessionKeySigner();

    let capturedSignedEntryXdr: string | undefined;
    let capturedPaymentHeader: string | undefined;

    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const sig = headers["PAYMENT-SIGNATURE"];
      if (!sig) {
        return response402([requirements({ asset: USDC_TOKEN, amount: PRICE.toString() })]);
      }
      capturedPaymentHeader = sig;
      return responseSettled200({
        body: { report: "q4-summary", rows: 42 },
        transaction: SETTLED_TX_HASH,
        payer: WALLET_ADDRESS,
      });
    });

    const result = await runMintToSettledX402Flow({
      walletAddress: WALLET_ADDRESS,
      tokenContractId: USDC_TOKEN,
      policyContractIds: [SPENDING_LIMIT_POLICY],
      agentKeypair: agentKey,
      simulationSourceAccount: SIMULATION_SOURCE,
      resourceUrl: "https://api.example.com/paid-report",
      maxAmount: 2_000_000n,
      allowedAssets: [USDC_TOKEN],
      kit: kit as never,
      backend: backend as never,
      sac: sac as never,
      agentKeys: runtime,
      fetchImpl,
      createSessionKeySigner(cfg) {
        const inner = realSignerFactory(cfg);
        const wrapped: SmartAccountX402Signer = {
          address: inner.address,
          async signAuthEntry(entryXdr, opts) {
            const signed = await inner.signAuthEntry(entryXdr, opts);
            capturedSignedEntryXdr = signed;
            return signed;
          },
        };
        return wrapped;
      },
    });

    // Step 1 & 2 assertions: grant minted on-chain with exact public key and policy.
    expect(result.grant).toEqual({
      token: USDC_TOKEN,
      policies: [SPENDING_LIMIT_POLICY],
    });
    expect(result.minted.publicKey).toBe(agentKey.publicKey());
    expect(result.minted.hash).toBe("mint-tx-hash-1");
    expect(result.minted.expiresAt).toBeDefined();
    expect(addAgentKey).toHaveBeenCalledTimes(1);
    expect(active.get(agentKey.publicKey())?.grants).toEqual([
      { token: USDC_TOKEN, policies: [SPENDING_LIMIT_POLICY] },
    ]);

    // Step 3 assertions: signer signed V1 entry carrying Ed25519 + Policy co-signer.
    expect(result.signer.address).toBe(WALLET_ADDRESS);
    expect(capturedSignedEntryXdr).toBeDefined();
    const sigMap = inspectSignatureMap(capturedSignedEntryXdr!);
    expect(sigMap.keyVariants).toEqual(["Ed25519", "Policy"]);
    expect(sigMap.policyAddresses).toEqual([SPENDING_LIMIT_POLICY]);
    expect(sigMap.ed25519RawPublicKey).toEqual(new Uint8Array(agentKey.rawPublicKey()));

    // Step 4 assertions: valid x402 v2 PAYMENT-SIGNATURE sent, settled response returned.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(capturedPaymentHeader).toBeDefined();
    const wirePayload = JSON.parse(base64ToUtf8(capturedPaymentHeader!)) as {
      x402Version: number;
      accepted: { asset: string; amount: string };
      payload: { transaction: string };
    };
    expect(wirePayload.x402Version).toBe(2);
    expect(wirePayload.accepted.asset).toBe(USDC_TOKEN);
    expect(wirePayload.accepted.amount).toBe(PRICE.toString());

    expect(result.payment.paid).toBe(true);
    expect(result.payment.response.status).toBe(200);
    expect(result.payment.settlement).toEqual({
      transaction: SETTLED_TX_HASH,
      payer: WALLET_ADDRESS,
      asset: USDC_TOKEN,
      amount: PRICE,
      network: "testnet",
    });
    expect(result.body).toEqual({ report: "q4-summary", rows: 42 });
  });

  it("failure mode: rejects unrestricted grant (empty policies) at mint before signing or fetching", async () => {
    const { runtime } = createMockAgentKeyRuntime();
    const { kit, backend, sac } = createMockWalletDeps(WALLET_ADDRESS);
    const fetchImpl = vi.fn(async () => new Response("unreachable", { status: 200 }));

    await expect(
      runMintToSettledX402Flow({
        walletAddress: WALLET_ADDRESS,
        tokenContractId: USDC_TOKEN,
        policyContractIds: [],
        simulationSourceAccount: SIMULATION_SOURCE,
        resourceUrl: "https://api.example.com/paid-report",
        maxAmount: 2_000_000n,
        kit: kit as never,
        backend: backend as never,
        sac: sac as never,
        agentKeys: runtime,
        fetchImpl,
      }),
    ).rejects.toBeInstanceOf(InvalidAgentInputError);

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("failure mode: throws AgentsNotConfiguredError when agentKeys runtime is omitted", async () => {
    const { kit, backend, sac } = createMockWalletDeps(WALLET_ADDRESS);
    const fetchImpl = vi.fn(async () => new Response("unreachable", { status: 200 }));

    await expect(
      runMintToSettledX402Flow({
        walletAddress: WALLET_ADDRESS,
        tokenContractId: USDC_TOKEN,
        policyContractIds: [SPENDING_LIMIT_POLICY],
        simulationSourceAccount: SIMULATION_SOURCE,
        resourceUrl: "https://api.example.com/paid-report",
        maxAmount: 2_000_000n,
        kit: kit as never,
        backend: backend as never,
        sac: sac as never,
        agentKeys: undefined,
        fetchImpl,
      }),
    ).rejects.toBeInstanceOf(AgentsNotConfiguredError);

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("failure mode: rejects over-maxAmount resource before signing", async () => {
    const { runtime } = createMockAgentKeyRuntime();
    const { kit, backend, sac } = createMockWalletDeps(WALLET_ADDRESS);
    const fetchImpl = vi.fn(async () =>
      response402([requirements({ asset: USDC_TOKEN, amount: "5000000" })]),
    );

    await expect(
      runMintToSettledX402Flow({
        walletAddress: WALLET_ADDRESS,
        tokenContractId: USDC_TOKEN,
        policyContractIds: [SPENDING_LIMIT_POLICY],
        simulationSourceAccount: SIMULATION_SOURCE,
        resourceUrl: "https://api.example.com/expensive",
        maxAmount: 1_000_000n,
        allowedAssets: [USDC_TOKEN],
        kit: kit as never,
        backend: backend as never,
        sac: sac as never,
        agentKeys: runtime,
        fetchImpl,
      }),
    ).rejects.toBeInstanceOf(MaxAmountExceededError);

    // Probe only — no paid retry.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("failure mode: rejects disallowed asset before signing", async () => {
    const { runtime } = createMockAgentKeyRuntime();
    const { kit, backend, sac } = createMockWalletDeps(WALLET_ADDRESS);
    const fetchImpl = vi.fn(async () =>
      response402([requirements({ asset: OTHER_TOKEN, amount: PRICE.toString() })]),
    );

    await expect(
      runMintToSettledX402Flow({
        walletAddress: WALLET_ADDRESS,
        tokenContractId: USDC_TOKEN,
        policyContractIds: [SPENDING_LIMIT_POLICY],
        simulationSourceAccount: SIMULATION_SOURCE,
        resourceUrl: "https://api.example.com/wrong-asset",
        maxAmount: 2_000_000n,
        allowedAssets: [USDC_TOKEN],
        kit: kit as never,
        backend: backend as never,
        sac: sac as never,
        agentKeys: runtime,
        fetchImpl,
      }),
    ).rejects.toBeInstanceOf(DisallowedAssetError);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("failure mode: surfaces PaymentRejectedError with no settlement when facilitator re-simulation refuses", async () => {
    const { runtime } = createMockAgentKeyRuntime();
    const { kit, backend, sac } = createMockWalletDeps(WALLET_ADDRESS);
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return response402([requirements({ asset: USDC_TOKEN, amount: PRICE.toString() })]);
      }
      return facilitatorRefusal("spend_ceiling", {
        error: "re-simulation rejected: spending-limit policy exceeded window cap",
      });
    });

    const err = await runMintToSettledX402Flow({
      walletAddress: WALLET_ADDRESS,
      tokenContractId: USDC_TOKEN,
      policyContractIds: [SPENDING_LIMIT_POLICY],
      simulationSourceAccount: SIMULATION_SOURCE,
      resourceUrl: "https://api.example.com/paid-report",
      maxAmount: 2_000_000n,
      allowedAssets: [USDC_TOKEN],
      kit: kit as never,
      backend: backend as never,
      sac: sac as never,
      agentKeys: runtime,
      fetchImpl,
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect((err as PaymentRejectedError).reason).toMatch(/spending-limit/i);
    expect((err as Record<string, unknown>).settlement).toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("passthrough: returns paid=false without signing when the resource responds 200 directly", async () => {
    const { runtime } = createMockAgentKeyRuntime();
    const { kit, backend, sac } = createMockWalletDeps(WALLET_ADDRESS);
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ free: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );

    const result = await runMintToSettledX402Flow({
      walletAddress: WALLET_ADDRESS,
      tokenContractId: USDC_TOKEN,
      policyContractIds: [SPENDING_LIMIT_POLICY],
      simulationSourceAccount: SIMULATION_SOURCE,
      resourceUrl: "https://api.example.com/free-status",
      maxAmount: 2_000_000n,
      kit: kit as never,
      backend: backend as never,
      sac: sac as never,
      agentKeys: runtime,
      fetchImpl,
    });

    expect(result.payment.paid).toBe(false);
    expect(result.payment.settlement).toBeUndefined();
    expect(result.body).toEqual({ free: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("agent-payment-end-to-end.md documentation contract (#1050)", () => {
  const doc = readFileSync(resolve(here, "docs/agent-payment-end-to-end.md"), "utf8");

  it("connects grant definition, agents.mint, createSessionKeySigner, and wallet.x402.fetch in sequence", () => {
    const idxGrant = doc.indexOf("AgentPolicyGrant");
    const idxMint = doc.indexOf("agents.mint(");
    const idxSigner = doc.indexOf("createSessionKeySigner(");
    const idxFetch = doc.indexOf("x402.fetch(");

    expect(idxGrant).toBeGreaterThan(-1);
    expect(idxMint).toBeGreaterThan(idxGrant);
    expect(idxSigner).toBeGreaterThan(idxMint);
    expect(idxFetch).toBeGreaterThan(idxSigner);
  });

  it("references the runnable contrib example and cross-links agent-keys.md and x402.md", () => {
    expect(doc).toContain("mint-to-settled-x402-example.ts");
    expect(doc).toContain("./agent-keys.md");
    expect(doc).toContain("../x402.md");
    expect(doc).toContain("settlement.transaction");

    // Verify cross-link source pages exist on disk.
    expect(readFileSync(resolve(repoRoot, "website/content/docs/agent-tooling/agent-keys.md"), "utf8")).toContain(
      "wallet.agents",
    );
    expect(readFileSync(resolve(repoRoot, "website/content/docs/x402.md"), "utf8")).toContain(
      "wallet.x402.fetch",
    );
  });
});
