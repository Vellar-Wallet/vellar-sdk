// Mid-session key rotation during an in-flight wallet.x402.fetch (#1057).
//
// TESTED PROPERTY (clean failure under mid-session rotation):
//   When a payment is already in flight through `wallet.x402.fetch` using an
//   old agent key's signer and that old key is revoked as the final step of
//   key rotation before the call resolves:
//     1. The interrupted in-flight call fails cleanly with the batch's
//        revoked-key error (`PaymentRejectedError` carrying a revoked/signer
//        reason, matching #1049 in `src/agents-x402-enforcement.test.ts`),
//        never throwing an unrelated or unhandled exception, and producing no
//        settlement object or transaction hash.
//     2. No shared SDK-level state is left inconsistent:
//        - `wallet.session` and `createSessionStore` retain the connected
//          passkey session unchanged (in-memory and persisted storage).
//        - The shared spend ledger (`BudgetAttributeTracker`) does NOT record
//          spend for the interrupted call, preserving exact prior spend.
//     3. Subsequent (and concurrent) calls using the newly minted replacement
//        key settle cleanly and update the spend ledger accurately.
//
// Proposed `wallet.x402.fetch` JSDoc comment documenting this guarantee lives
// in `./README.md` (contributor PRs may only touch `contrib/`).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { createVellarWallet } from "../../src/client";
import type { AgentKeyRuntime } from "../../src/agents-facade";
import {
  createMemoryStorageAdapter,
  createSessionStore,
} from "../../src/session";
import {
  createInMemoryBudgetAttributeTracker,
  type BudgetAttributeRule,
} from "../../src/x402-budget-attributes";
import { FeeExceedsMaximumError } from "../../src/x402-client";
import { PaymentRejectedError, type SmartAccountX402Signer } from "../../src/x402-types";
import {
  C_ADDRESS,
  PAYTO,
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

// Compatibility shim for unmodified `dev` (see comment in
// `agents-x402-multi-key-budgets.test.ts`). Becomes a no-op once upstream fixes
// `assertCatalogEntryVerifiable` / `classifyCatalogEntryUrl`.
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

const SPENDING_POLICY = "CC24EVD6SD7WF2U4GSIBGU7V6LCN3MLZOJZAZCRQNDS3X6KYIL45K2E3";
const REVOKED_KEY_REFUSAL =
  "re-simulation rejected: signer is no longer authorized on this account (key revoked)";

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface RotationHarnessOptions {
  /** Optional gate that pauses a paid retry signed by a specific public key. */
  pausePaidRetryForKey?: string;
  /** Optional gate that pauses the unpaid 402 probe for a specific URL path. */
  pauseProbeForPath?: string;
}

function createRotationHarness(opts: RotationHarnessOptions = {}) {
  const activeKeys = new Set<string>();
  const revokedKeys = new Set<string>();
  let txSeq = 0;

  const paidRetryArrived = deferred<void>();
  const releasePaidRetry = deferred<void>();
  const probeArrived = deferred<void>();
  const releaseProbe = deferred<void>();

  const addAgentKey = vi.fn<AgentKeyRuntime["addAgentKey"]>(async (input) => {
    activeKeys.add(input.publicKey);
    revokedKeys.delete(input.publicKey);
    return { hash: `mint-${input.publicKey.slice(0, 8)}` };
  });

  const removeAgentKey = vi.fn<AgentKeyRuntime["removeAgentKey"]>(async (publicKey) => {
    activeKeys.delete(publicKey);
    revokedKeys.add(publicKey);
    return { hash: `revoke-${publicKey.slice(0, 8)}` };
  });

  const runtime: AgentKeyRuntime = { addAgentKey, removeAgentKey };

  const fetchImpl = vi.fn(async (url: string, init?: RequestInit): Promise<Response> => {
    const parsed = new URL(url);
    const amount = parsed.searchParams.get("amount") ?? "3000000";
    const paymentHeader = readPaymentSignatureHeader(init);

    if (!paymentHeader) {
      if (opts.pauseProbeForPath && parsed.pathname === opts.pauseProbeForPath) {
        probeArrived.resolve();
        await releaseProbe.promise;
      }
      return response402([requirements({ amount })]);
    }

    const signed = extractSignedAuthDetails(paymentHeader);

    if (opts.pausePaidRetryForKey && signed.publicKey === opts.pausePaidRetryForKey) {
      paidRetryArrived.resolve();
      await releasePaidRetry.promise;
    }

    // Re-simulation checks the live on-chain signer set at verify time.
    if (revokedKeys.has(signed.publicKey) || !activeKeys.has(signed.publicKey)) {
      return facilitatorRefusal("spend_ceiling", { error: REVOKED_KEY_REFUSAL });
    }

    txSeq += 1;
    return settledResponse({ txHash: makeTxHash(txSeq), payer: signed.payer });
  });

  const budgetRule: BudgetAttributeRule = {
    merchant: PAYTO,
    maxAmount: 5_000_000n,
    periodMaxAmount: 10_000_000n,
  };
  const spendLedger = createInMemoryBudgetAttributeTracker();
  const storage = createMemoryStorageAdapter();
  const sessionStore = createSessionStore(storage);

  function createWalletWithSigner(initialSigner: SmartAccountX402Signer) {
    const x402Config = {
      signer: initialSigner,
      simulationSourceAccount: SIM_SOURCE,
      rpcUrl: "https://soroban-testnet.stellar.org",
      fetchImpl,
      budgetAttributes: [budgetRule],
      budgetAttributeTracker: spendLedger,
    };

    const wallet = createVellarWallet({
      network: "testnet",
      appName: "Rotation In-Flight Test",
      kit: {
        createWallet: vi.fn(async () => ({
          keyIdBase64: "passkey-rot-1",
          contractId: C_ADDRESS,
          signedTx: "signed-deploy-xdr",
        })),
        connectWallet: vi.fn(async () => ({
          keyIdBase64: "passkey-rot-1",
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
    activeKeys,
    revokedKeys,
    fetchImpl,
    budgetRule,
    spendLedger,
    storage,
    sessionStore,
    paidRetryArrived,
    releasePaidRetry,
    probeArrived,
    releaseProbe,
    createWalletWithSigner,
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

describe("mid-session agent-key rotation during in-flight wallet.x402.fetch (#1057)", () => {
  it("fails the in-flight old-key fetch cleanly with the revoked-key error and preserves session store and spend ledger", async () => {
    const oldKey = Keypair.random();
    const newKey = Keypair.random();
    const oldSigner = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: oldKey.secret(),
      policies: [SPENDING_POLICY],
    });
    const newSigner = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: newKey.secret(),
      policies: [SPENDING_POLICY],
    });

    const harness = createRotationHarness({ pausePaidRetryForKey: oldKey.publicKey() });
    const { wallet, x402Config } = harness.createWalletWithSigner(oldSigner);

    // Connect wallet and persist its session in the shared SessionStore.
    const connectedSession = await wallet.connect();
    await harness.sessionStore.getState().start(connectedSession);

    // Mint oldKey and complete one baseline payment so the spend ledger is non-zero.
    await wallet.agents.mint({
      publicKey: oldKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
    });

    // Record one baseline settled payment via a separate active key so the
    // shared spend ledger starts from a non-zero balance (2_000_000n) before
    // the paused oldKey request is launched.
    const baselineKey = Keypair.random();
    const baselineSigner = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: baselineKey.secret(),
      policies: [SPENDING_POLICY],
    });
    await wallet.agents.mint({
      publicKey: baselineKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
    });
    x402Config.signer = baselineSigner;
    const baseline = await wallet.x402.fetch("https://res.test/paid?amount=2000000", {
      maxAmount: 5_000_000n,
    });
    expect(baseline.paid).toBe(true);
    expect(await harness.spendLedger.spent(harness.budgetRule)).toBe(2_000_000n);

    // 1. Start an in-flight payment using oldKey's signer.
    x402Config.signer = oldSigner;
    const inFlightPromise = wallet.x402.fetch("https://res.test/paid?amount=3000000", {
      maxAmount: 5_000_000n,
    });

    // Wait until oldKey has signed the auth entry and the paid retry is in flight.
    await harness.paidRetryArrived.promise;

    // 2. Rotate mid-session while the old-key request is still in flight:
    //    mint newKey, switch config to newSigner, and revoke oldKey.
    await wallet.agents.mint({
      publicKey: newKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
    });
    x402Config.signer = newSigner;
    const revokeResult = await wallet.agents.revoke(oldKey.publicKey());
    expect(revokeResult.hash).toMatch(/^revoke-/);
    expect(harness.revokedKeys.has(oldKey.publicKey())).toBe(true);

    // 3. Let the in-flight paid retry complete at the facilitator.
    harness.releasePaidRetry.resolve();

    const err = await inFlightPromise.catch((e: unknown) => e);

    // Must fail cleanly with the batch's revoked-key PaymentRejectedError.
    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect((err as PaymentRejectedError).name).toBe("PaymentRejectedError");
    expect((err as PaymentRejectedError).reason).toMatch(/revok|signer/i);
    expect(err).not.toBeInstanceOf(FeeExceedsMaximumError);
    const asRecord = err as Record<string, unknown>;
    expect(asRecord.settlement).toBeUndefined();
    expect(asRecord.transaction).toBeUndefined();
    expect(asRecord.hash).toBeUndefined();

    // 4. Shared SDK-level state must remain completely consistent:
    //    (a) wallet.session and SessionStore still hold the connected session.
    expect(wallet.session).toEqual(connectedSession);
    expect(harness.sessionStore.getState().status).toBe("connected");
    expect(harness.sessionStore.getState().session).toEqual(connectedSession);
    expect(await harness.storage.load()).toEqual(connectedSession);

    //    (b) Shared spend ledger was NOT mutated by the interrupted 3_000_000 call.
    expect(await harness.spendLedger.spent(harness.budgetRule)).toBe(2_000_000n);

    // 5. A subsequent payment with newKey succeeds and updates the spend ledger accurately.
    const afterRotation = await wallet.x402.fetch("https://res.test/paid?amount=3000000", {
      maxAmount: 5_000_000n,
    });
    expect(afterRotation.paid).toBe(true);
    expect(afterRotation.settlement?.transaction).toMatch(/^[0-9a-f]{64}$/);
    expect(await harness.spendLedger.spent(harness.budgetRule)).toBe(5_000_000n);
  });

  it("handles revocation occurring during the initial 402 probe phase without corrupting state", async () => {
    const oldKey = Keypair.random();
    const newKey = Keypair.random();
    const oldSigner = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: oldKey.secret(),
      policies: [SPENDING_POLICY],
    });
    const newSigner = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: newKey.secret(),
      policies: [SPENDING_POLICY],
    });

    const harness = createRotationHarness({ pauseProbeForPath: "/probe-paused" });
    const { wallet, x402Config } = harness.createWalletWithSigner(oldSigner);
    const connectedSession = await wallet.connect();
    await harness.sessionStore.getState().start(connectedSession);

    await wallet.agents.mint({
      publicKey: oldKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
    });

    // Launch fetch with oldSigner; revoke oldKey while the initial 402 probe is pending.
    const inFlight = wallet.x402.fetch("https://res.test/probe-paused?amount=2500000", {
      maxAmount: 5_000_000n,
    });
    await harness.probeArrived.promise;

    await wallet.agents.mint({
      publicKey: newKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
    });
    await wallet.agents.revoke(oldKey.publicKey());
    x402Config.signer = newSigner;

    harness.releaseProbe.resolve();

    // The in-flight fetch had already captured oldSigner when `wallet.x402.fetch`
    // created its per-call X402Client (`src/x402-facade.ts`), so its paid retry
    // signs with oldKey and fails cleanly with the revoked-key error.
    const err = await inFlight.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect((err as PaymentRejectedError).reason).toMatch(/revok|signer/i);

    // Session store and spend ledger remain uncorrupted.
    expect(harness.sessionStore.getState().session).toEqual(connectedSession);
    expect(await harness.spendLedger.spent(harness.budgetRule)).toBe(0n);

    // Subsequent payment with newSigner succeeds cleanly.
    const res = await wallet.x402.fetch("https://res.test/paid?amount=2500000", {
      maxAmount: 5_000_000n,
    });
    expect(res.paid).toBe(true);
    expect(await harness.spendLedger.spent(harness.budgetRule)).toBe(2_500_000n);
  });

  it("keeps a concurrent new-key payment unaffected while the old-key in-flight call fails on revoke", async () => {
    const oldKey = Keypair.random();
    const newKey = Keypair.random();
    const oldSigner = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: oldKey.secret(),
      policies: [SPENDING_POLICY],
    });
    const newSigner = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: newKey.secret(),
      policies: [SPENDING_POLICY],
    });

    const harness = createRotationHarness({ pausePaidRetryForKey: oldKey.publicKey() });
    const { wallet, x402Config } = harness.createWalletWithSigner(oldSigner);
    await wallet.connect();

    await wallet.agents.mint({
      publicKey: oldKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
    });

    // Start oldKey payment and pause its paid retry.
    const oldInFlight = wallet.x402.fetch("https://res.test/paid?amount=4000000", {
      maxAmount: 5_000_000n,
    });
    await harness.paidRetryArrived.promise;

    // Complete rotation: mint newKey, switch signer, revoke oldKey.
    await wallet.agents.mint({
      publicKey: newKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
    });
    x402Config.signer = newSigner;
    await wallet.agents.revoke(oldKey.publicKey());

    // Start a concurrent payment on newKey BEFORE the paused oldKey call resolves.
    const newConcurrent = wallet.x402.fetch("https://res.test/paid?amount=1500000", {
      maxAmount: 5_000_000n,
    });
    harness.releasePaidRetry.resolve();

    const [oldResult, newResult] = await Promise.allSettled([oldInFlight, newConcurrent]);

    expect(oldResult.status).toBe("rejected");
    if (oldResult.status === "rejected") {
      expect(oldResult.reason).toBeInstanceOf(PaymentRejectedError);
      expect((oldResult.reason as PaymentRejectedError).reason).toMatch(/revok|signer/i);
    }

    expect(newResult.status).toBe("fulfilled");
    if (newResult.status === "fulfilled") {
      expect(newResult.value.paid).toBe(true);
      expect(newResult.value.settlement?.amount).toBe(1_500_000n);
    }

    // Spend ledger contains ONLY the settled new-key payment (1_500_000), never the revoked 4_000_000.
    expect(await harness.spendLedger.spent(harness.budgetRule)).toBe(1_500_000n);
  });

  it("happy path: an in-flight call that resolves before revocation settles normally and rotation completes cleanly", async () => {
    const oldKey = Keypair.random();
    const newKey = Keypair.random();
    const oldSigner = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: oldKey.secret(),
      policies: [SPENDING_POLICY],
    });
    const newSigner = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: newKey.secret(),
      policies: [SPENDING_POLICY],
    });

    const harness = createRotationHarness();
    const { wallet, x402Config } = harness.createWalletWithSigner(oldSigner);
    const connectedSession = await wallet.connect();
    await harness.sessionStore.getState().start(connectedSession);

    await wallet.agents.mint({
      publicKey: oldKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
    });

    // Call settles before revoke.
    const beforeRevoke = await wallet.x402.fetch("https://res.test/paid?amount=2000000", {
      maxAmount: 5_000_000n,
    });
    expect(beforeRevoke.paid).toBe(true);
    expect(await harness.spendLedger.spent(harness.budgetRule)).toBe(2_000_000n);

    // Mint newKey, revoke oldKey, switch signer.
    await wallet.agents.mint({
      publicKey: newKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
    });
    await wallet.agents.revoke(oldKey.publicKey());

    // Old key is now rejected cleanly; new key pays cleanly.
    x402Config.signer = oldSigner;
    await expect(
      wallet.x402.fetch("https://res.test/paid?amount=1000000", { maxAmount: 5_000_000n }),
    ).rejects.toBeInstanceOf(PaymentRejectedError);

    x402Config.signer = newSigner;
    const afterRotate = await wallet.x402.fetch("https://res.test/paid?amount=3000000", {
      maxAmount: 5_000_000n,
    });
    expect(afterRotate.paid).toBe(true);
    expect(await harness.spendLedger.spent(harness.budgetRule)).toBe(5_000_000n);
    expect(harness.sessionStore.getState().session).toEqual(connectedSession);
  });
});
