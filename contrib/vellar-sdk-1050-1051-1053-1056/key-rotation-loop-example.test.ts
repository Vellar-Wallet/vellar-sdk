// Issue #1056: Unit tests for zero-downtime agent key rotation in a
// long-running x402 payment loop, covering happy path, strict ordering,
// rollback on every failure mode, and the revoke-first outage anti-pattern.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { createVellarWallet } from "../../src/client";
import { PaymentRejectedError, type SmartAccountX402Signer } from "../../src/x402-types";
import { facilitatorRefusal, requirements, response402 } from "../../src/x402-test-fixtures";
import {
  createRotatableSigner,
  rotateAgentKey,
  runContinuousPaymentLoop,
} from "./key-rotation-loop-example";
import { resolveCreateSessionKeySigner } from "./session-signer-compat";
import {
  createMockAgentKeyRuntime,
  createMockWalletDeps,
  inspectSignatureMap,
  responseSettled200,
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
const TICK_PRICE = 500_000n;

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Resolve which public key (from a candidate set) produced a raw 32-byte Ed25519 key. */
function identifyPublicKey(
  rawPk: Uint8Array | undefined,
  candidates: readonly string[],
): string | undefined {
  if (!rawPk) return undefined;
  for (const pk of candidates) {
    const candidateRaw = new Uint8Array(Keypair.fromPublicKey(pk).rawPublicKey());
    if (bytesEqual(rawPk, candidateRaw)) return pk;
  }
  return undefined;
}

/**
 * Facilitator double that checks the REAL Ed25519 public key embedded inside
 * the last signed auth entry against the live `active` / `revoked` signer sets
 * maintained by `createMockAgentKeyRuntime()`.
 */
function liveKeyRegistryFacilitator(opts: {
  active: ReturnType<typeof createMockAgentKeyRuntime>["active"];
  revoked: ReturnType<typeof createMockAgentKeyRuntime>["revoked"];
  knownPublicKeys: () => string[];
  getLastSignedEntryXdr: () => string | undefined;
  settledSigners: string[];
}) {
  let txCounter = 0;
  return vi.fn(async (_url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (!headers["PAYMENT-SIGNATURE"]) {
      return response402([requirements({ asset: USDC_TOKEN, amount: TICK_PRICE.toString() })]);
    }

    const signedXdr = opts.getLastSignedEntryXdr();
    const sigMap = signedXdr ? inspectSignatureMap(signedXdr) : undefined;
    const signerPk = identifyPublicKey(sigMap?.ed25519RawPublicKey, opts.knownPublicKeys());

    if (!signerPk || opts.revoked.has(signerPk) || !opts.active.has(signerPk)) {
      return facilitatorRefusal("spend_ceiling", {
        error: "re-simulation rejected: signer is not authorized on this wallet (key revoked or not minted)",
      });
    }

    txCounter += 1;
    opts.settledSigners.push(signerPk);
    const hash = `${txCounter.toString(16).padStart(64, "0")}`;
    return responseSettled200({
      body: { tick: txCounter, signedBy: signerPk },
      transaction: hash,
      payer: WALLET_ADDRESS,
    });
  });
}

beforeEach(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", { credentials: {} });
  vi.spyOn(AssembledTransaction, "build").mockImplementation((async (opts: { contractId: string }) => {
    const entry = unsignedTransferAuthEntry({
      wallet: WALLET_ADDRESS,
      token: opts.contractId,
      amount: TICK_PRICE,
    });
    return {
      built: {
        operations: [{ auth: [entry] }],
        toXDR: () => `loop-tx-${opts.contractId}`,
      },
    };
  }) as never);
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: 4_000_000,
  } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function setupLoopEnvironment() {
  const createSessionKeySigner = await resolveCreateSessionKeySigner();
  const oldKey = Keypair.random();
  const nextKey = Keypair.random();
  const { runtime, active, revoked, events, addAgentKey, removeAgentKey } =
    createMockAgentKeyRuntime();
  const { kit, backend, sac } = createMockWalletDeps(WALLET_ADDRESS);

  let lastSignedEntryXdr: string | undefined;
  const settledSigners: string[] = [];

  const wrapSigner = (inner: SmartAccountX402Signer): SmartAccountX402Signer => ({
    address: inner.address,
    async signAuthEntry(entryXdr, opts) {
      const signed = await inner.signAuthEntry(entryXdr, opts);
      lastSignedEntryXdr = signed;
      return signed;
    },
  });

  const initialSigner = wrapSigner(
    createSessionKeySigner({
      address: WALLET_ADDRESS,
      secretKey: oldKey.secret(),
      policies: [SPENDING_LIMIT_POLICY],
    }),
  );
  const rotatableSigner = createRotatableSigner(initialSigner);

  const fetchImpl = liveKeyRegistryFacilitator({
    active,
    revoked,
    knownPublicKeys: () => [oldKey.publicKey(), nextKey.publicKey()],
    getLastSignedEntryXdr: () => lastSignedEntryXdr,
    settledSigners,
  });

  const wallet = createVellarWallet({
    network: "testnet",
    appName: "Rotation Loop Test",
    kit: kit as never,
    backend: backend as never,
    sac: sac as never,
    isValidAddress: () => true,
    agentKeys: runtime,
    x402: {
      signer: rotatableSigner,
      simulationSourceAccount: SIMULATION_SOURCE,
      rpcUrl: "https://soroban-testnet.stellar.org",
      fetchImpl,
    },
  });
  await wallet.connect();

  // Mint the initial key so the loop starts with an active on-chain signer.
  await wallet.agents.mint({
    publicKey: oldKey.publicKey(),
    grants: [{ token: USDC_TOKEN, policies: [SPENDING_LIMIT_POLICY] }],
  });

  return {
    wallet,
    oldKey,
    nextKey,
    runtime,
    active,
    revoked,
    events,
    addAgentKey,
    removeAgentKey,
    rotatableSigner,
    settledSigners,
    fetchImpl,
    createSessionKeySigner: (cfg: Parameters<typeof createSessionKeySigner>[0]) =>
      wrapSigner(createSessionKeySigner(cfg)),
  };
}

describe("zero-downtime agent key rotation in a long-running x402 loop (#1056)", () => {
  it("happy path: rotates mid-loop with zero dropped payments and strict mint -> verify -> swap -> revoke order", async () => {
    const env = await setupLoopEnvironment();
    const steps: string[] = [];

    const loopResult = await runContinuousPaymentLoop({
      x402: env.wallet.x402,
      urls: [
        "https://api.example.com/tick/1",
        "https://api.example.com/tick/2",
        "https://api.example.com/tick/3",
        "https://api.example.com/tick/4",
      ],
      maxAmount: 1_000_000n,
      allowedAssets: [USDC_TOKEN],
      rotateAfterTick: 2,
      onRotate: () =>
        rotateAgentKey({
          agents: env.wallet.agents,
          rotatableSigner: env.rotatableSigner,
          currentPublicKey: env.oldKey.publicKey(),
          nextKeypair: env.nextKey,
          grants: [{ token: USDC_TOKEN, policies: [SPENDING_LIMIT_POLICY] }],
          policies: [SPENDING_LIMIT_POLICY],
          createSessionKeySigner: env.createSessionKeySigner,
          onStep: (s) => steps.push(s),
          verifyReplacement: async (replacementSigner) => {
            // Confirm replacement key is active on-chain and produces a valid V1 signature.
            expect(env.active.has(env.nextKey.publicKey())).toBe(true);
            expect(env.active.has(env.oldKey.publicKey())).toBe(true); // overlap!
            expect(env.revoked.has(env.oldKey.publicKey())).toBe(false);
            const entry = unsignedTransferAuthEntry({
              wallet: WALLET_ADDRESS,
              token: USDC_TOKEN,
              amount: TICK_PRICE,
            });
            const signed = await replacementSigner.signAuthEntry(entry.toXDR("base64"), {
              networkPassphrase: "Test SDF Network ; September 2015",
              expirationLedger: 4_000_020,
            });
            const map = inspectSignatureMap(signed);
            expect(map.policyAddresses).toEqual([SPENDING_LIMIT_POLICY]);
          },
        }),
    });

    // Zero downtime: every single tick settled cleanly.
    expect(loopResult.responses).toHaveLength(4);
    for (const res of loopResult.responses) {
      expect(res.paid).toBe(true);
      expect(res.settlement?.transaction).toMatch(/^[0-9a-f]{64}$/);
    }

    // Ticks 1-2 used oldKey, ticks 3-4 used nextKey.
    expect(env.settledSigners).toEqual([
      env.oldKey.publicKey(),
      env.oldKey.publicKey(),
      env.nextKey.publicKey(),
      env.nextKey.publicKey(),
    ]);

    // Strict ordering: mint(new) -> verify -> swap -> drain -> revoke(old).
    expect(steps).toEqual(["minted", "verified", "swapped", "drained", "revoked"]);
    expect(env.events).toEqual([
      `mint:${env.oldKey.publicKey()}`,
      `mint:${env.nextKey.publicKey()}`,
      `revoke:${env.oldKey.publicKey()}`,
    ]);

    // Post-rotation: oldKey is revoked and rejected if reused; nextKey remains active.
    expect(env.revoked.has(env.oldKey.publicKey())).toBe(true);
    expect(env.active.has(env.nextKey.publicKey())).toBe(true);

    // Attempting to pay directly with a stale signer for the revoked oldKey fails immediately.
    const staleWallet = createVellarWallet({
      network: "testnet",
      appName: "Stale Key Check",
      ...createMockWalletDeps(WALLET_ADDRESS),
      isValidAddress: () => true,
      x402: {
        signer: env.createSessionKeySigner({
          address: WALLET_ADDRESS,
          secretKey: env.oldKey.secret(),
          policies: [SPENDING_LIMIT_POLICY],
        }),
        simulationSourceAccount: SIMULATION_SOURCE,
        rpcUrl: "https://soroban-testnet.stellar.org",
        fetchImpl: env.fetchImpl,
      },
    } as never);

    await expect(
      staleWallet.x402.fetch("https://api.example.com/tick/stale", {
        maxAmount: 1_000_000n,
      }),
    ).rejects.toBeInstanceOf(PaymentRejectedError);
  });

  it("failure mode: mint failure aborts rotation without revoking original key — loop stays up", async () => {
    const env = await setupLoopEnvironment();
    env.addAgentKey.mockRejectedValueOnce(new Error("passkey prompt cancelled by user"));

    await expect(
      rotateAgentKey({
        agents: env.wallet.agents,
        rotatableSigner: env.rotatableSigner,
        currentPublicKey: env.oldKey.publicKey(),
        nextKeypair: env.nextKey,
        grants: [{ token: USDC_TOKEN, policies: [SPENDING_LIMIT_POLICY] }],
        policies: [SPENDING_LIMIT_POLICY],
        createSessionKeySigner: env.createSessionKeySigner,
      }),
    ).rejects.toThrow(/passkey prompt cancelled/);

    // Original key was NEVER revoked and loop keeps paying seamlessly.
    expect(env.removeAgentKey).not.toHaveBeenCalled();
    expect(env.active.has(env.oldKey.publicKey())).toBe(true);

    const res = await env.wallet.x402.fetch("https://api.example.com/tick/after-failed-mint", {
      maxAmount: 1_000_000n,
    });
    expect(res.paid).toBe(true);
    expect(env.settledSigners).toEqual([env.oldKey.publicKey()]);
  });

  it("failure mode: replacement verification failure aborts before swap or revoke — loop stays up", async () => {
    const env = await setupLoopEnvironment();
    const signerBefore = env.rotatableSigner.current();

    await expect(
      rotateAgentKey({
        agents: env.wallet.agents,
        rotatableSigner: env.rotatableSigner,
        currentPublicKey: env.oldKey.publicKey(),
        nextKeypair: env.nextKey,
        grants: [{ token: USDC_TOKEN, policies: [SPENDING_LIMIT_POLICY] }],
        policies: [SPENDING_LIMIT_POLICY],
        createSessionKeySigner: env.createSessionKeySigner,
        verifyReplacement: async () => {
          throw new Error("replacement preflight re-simulation failed");
        },
      }),
    ).rejects.toThrow(/preflight re-simulation failed/);

    // Signer was NOT swapped and original key was NEVER revoked.
    expect(env.rotatableSigner.current()).toBe(signerBefore);
    expect(env.removeAgentKey).not.toHaveBeenCalled();
    expect(env.revoked.has(env.oldKey.publicKey())).toBe(false);

    const res = await env.wallet.x402.fetch("https://api.example.com/tick/after-failed-verify", {
      maxAmount: 1_000_000n,
    });
    expect(res.paid).toBe(true);
    expect(env.settledSigners).toEqual([env.oldKey.publicKey()]);
  });

  it("failure mode: rotatableSigner refuses swapping to a signer for a different wallet address", async () => {
    const env = await setupLoopEnvironment();
    const wrongAddressSigner: SmartAccountX402Signer = {
      address: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
      async signAuthEntry(entryXdr) {
        return entryXdr;
      },
    };

    expect(() => env.rotatableSigner.swap(wrongAddressSigner)).toThrow(/does not match wallet/);
    expect(env.rotatableSigner.address).toBe(WALLET_ADDRESS);
  });

  it("failure mode: revoke failure after swap surfaces error while loop keeps running on replacement", async () => {
    const env = await setupLoopEnvironment();
    env.removeAgentKey.mockRejectedValueOnce(new Error("transient relayer timeout during revoke"));

    await expect(
      rotateAgentKey({
        agents: env.wallet.agents,
        rotatableSigner: env.rotatableSigner,
        currentPublicKey: env.oldKey.publicKey(),
        nextKeypair: env.nextKey,
        grants: [{ token: USDC_TOKEN, policies: [SPENDING_LIMIT_POLICY] }],
        policies: [SPENDING_LIMIT_POLICY],
        createSessionKeySigner: env.createSessionKeySigner,
      }),
    ).rejects.toThrow(/transient relayer timeout/);

    // Replacement is already swapped in -> loop keeps settling with zero downtime!
    const res = await env.wallet.x402.fetch("https://api.example.com/tick/after-failed-revoke", {
      maxAmount: 1_000_000n,
    });
    expect(res.paid).toBe(true);
    expect(env.settledSigners).toEqual([env.nextKey.publicKey()]);

    // Retrying revoke idempotently completes cleanup.
    await env.wallet.agents.revoke(env.oldKey.publicKey());
    expect(env.revoked.has(env.oldKey.publicKey())).toBe(true);
  });

  it("anti-pattern proof: revoking before minting creates an outage window where loop payments fail", async () => {
    const env = await setupLoopEnvironment();

    // Anti-pattern: revoke original key BEFORE minting replacement.
    await env.wallet.agents.revoke(env.oldKey.publicKey());

    // During the gap (zero valid signers), the running payment loop fails immediately.
    await expect(
      env.wallet.x402.fetch("https://api.example.com/tick/during-gap", {
        maxAmount: 1_000_000n,
      }),
    ).rejects.toBeInstanceOf(PaymentRejectedError);
  });
});

describe("agent-key-rotation.md documentation contract (#1056)", () => {
  const doc = readFileSync(resolve(here, "docs/agent-key-rotation.md"), "utf8");

  it("explicitly enforces the mint -> verify -> swap -> revoke ordering and warns against revoking first", () => {
    expect(doc).toContain("Never revoke the original key before the replacement is confirmed minted");
    expect(doc).toContain("agents.mint");
    expect(doc).toContain("agents.revoke");
    expect(doc).toContain("createSessionKeySigner");
    expect(doc).toContain("createRotatableSigner");
    expect(doc).toContain("waitForDrain");
    expect(doc).toContain("PaymentRejectedError");
  });

  it("covers failure/rollback behavior, routine vs emergency compromise, and cross-links agent-keys.md", () => {
    expect(doc).toContain("Failure and rollback behavior");
    expect(doc).toContain("emergency compromise");
    expect(doc).toContain("key-rotation-loop-example.ts");
    expect(doc).toContain("./agent-keys.md");

    // Verify cross-link source page exists on disk.
    expect(
      readFileSync(resolve(repoRoot, "website/content/docs/agent-tooling/agent-keys.md"), "utf8"),
    ).toContain("wallet.agents.revoke");
  });
});
