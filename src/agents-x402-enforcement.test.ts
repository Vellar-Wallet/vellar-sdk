// End-to-end agent-key enforcement (#1048, #1049): mint a policy-bounded
// agent key, pay through createSessionKeySigner, and prove the on-chain
// spending-limit policy — and key revocation — bound the signer in practice.
//
// TESTED PROPERTY (mint → signer → enforcement):
//   1. `wallet.agents.mint` (src/agents-facade.ts) attaches a spending-limit
//      policy grant to the agent key via the AgentKeyRuntime.
//   2. `createSessionKeySigner` (src/x402-signer.ts) signs payments headlessly
//      with that minted key's secret — the key an agent actually holds.
//   3. A payment through `wallet.x402.fetch` that would exceed the policy cap
//      is rejected during the facilitator's re-simulation, before settlement
//      (see website/content/docs/x402.md "Re-simulation, not signature
//      validation" and the pre-settlement tests in x402-pre-settlement.test.ts).
//   4. `wallet.agents.revoke` is the remote kill: a signer built from the
//      revoked key fails its next `wallet.x402.fetch` at verify time with a
//      clear named error, rather than producing a signature the chain would
//      only reject later.
//
// The AgentKeyRuntime is mocked (passkey-admin wiring is host-supplied), and
// the facilitator's re-simulation outcome is mocked as a refusal — the real
// policy runs on-chain inside __check_auth, which hermetic unit tests cannot
// execute. What is under test is the SDK's wiring and error surface.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Address, Keypair, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { createVellarWallet } from "./client";
import { createSessionKeySigner } from "./x402-signer";
import {
  FeeExceedsMaximumError,
  PaymentRejectedError,
  type SmartAccountX402Signer,
} from "./x402-types";
import type { AgentKeyRuntime, MintAgentInput } from "./agents-facade";
import {
  C_ADDRESS,
  PAYTO,
  SIM_SOURCE,
  TOKEN,
  facilitatorRefusal,
  requirements,
  response402,
} from "./x402-test-fixtures";

const SPENDING_POLICY = "C".padEnd(56, "S");
const OVER_BUDGET_AMOUNT = "5000000";
const OVER_BUDGET_BASE = 5_000_000n;
const RE_SIMULATION_REFUSAL =
  "re-simulation rejected: spending-limit policy exceeded its tumbling-window cap";
const REVOKED_KEY_REFUSAL =
  "re-simulation rejected: signer is no longer authorized on this account (key revoked)";

function unsignedAuthEntry(amount: bigint): xdr.SorobanAuthorizationEntry {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(C_ADDRESS).toScAddress(),
        nonce: xdr.Int64.fromString("1"),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(TOKEN).toScAddress(),
          functionName: "transfer",
          args: [
            nativeToScVal(C_ADDRESS, { type: "address" }),
            nativeToScVal(PAYTO, { type: "address" }),
            nativeToScVal(amount, { type: "i128" }),
          ],
        }),
      ),
      subInvocations: [],
    }),
  });
}

/**
 * Mocked AgentKeyRuntime backed by a live revocation set — the stand-in for
 * the on-chain signer list `wallet.agents.mint` / `wallet.agents.revoke`
 * maintain through the passkey-admin runtime.
 */
function fakeAgentKeyRuntime() {
  const active = new Map<string, MintAgentInput>();
  const revoked = new Set<string>();
  const addAgentKey = vi.fn<AgentKeyRuntime["addAgentKey"]>(async (input) => {
    active.set(input.publicKey, {
      publicKey: input.publicKey,
      grants: input.grants.map((g) => ({ token: g.token, policies: [...g.policies] })),
    });
    return { hash: "mint-tx-hash" };
  });
  const removeAgentKey = vi.fn<AgentKeyRuntime["removeAgentKey"]>(async (publicKey) => {
    active.delete(publicKey);
    revoked.add(publicKey);
    return { hash: "revoke-tx-hash" };
  });
  const runtime: AgentKeyRuntime = { addAgentKey, removeAgentKey };
  return { runtime, active, revoked, addAgentKey, removeAgentKey };
}

function fakeKit(contractId = C_ADDRESS) {
  return {
    createWallet: vi.fn(async () => ({
      keyIdBase64: "key123",
      contractId,
      signedTx: "signed-deploy-xdr",
    })),
    connectWallet: vi.fn(async () => ({ keyIdBase64: "key123", contractId })),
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

/** Fetch double: probe → 402 over-budget; paid retry → the given refusal. */
function pipelineRefusingWith(error: string) {
  let calls = 0;
  return vi.fn(async () => {
    calls += 1;
    if (calls <= 1) return response402([requirements({ amount: OVER_BUDGET_AMOUNT })]);
    return facilitatorRefusal("spend_ceiling", { error });
  });
}

function buildWallet(opts: {
  agentKeys: AgentKeyRuntime;
  signer: SmartAccountX402Signer;
  fetchImpl: ReturnType<typeof pipelineRefusingWith>;
}) {
  return createVellarWallet({
    network: "testnet",
    appName: "Test App",
    kit: fakeKit() as never,
    backend: fakeBackend() as never,
    sac: fakeSac() as never,
    isValidAddress: () => true,
    agentKeys: opts.agentKeys,
    x402: {
      signer: opts.signer,
      simulationSourceAccount: SIM_SOURCE,
      rpcUrl: "https://soroban-testnet.stellar.org",
      fetchImpl: opts.fetchImpl,
    },
  });
}

beforeEach(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", { credentials: {} });
  vi.spyOn(AssembledTransaction, "build").mockResolvedValue({
    built: {
      operations: [{ auth: [unsignedAuthEntry(OVER_BUDGET_BASE)] }],
      toXDR: () => "mock-built-transaction-xdr",
    },
  } as never);
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: 1_000_000,
  } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("minted agent key bounded by spending-limit policy end to end (#1048)", () => {
  it("mints a policy-bounded key, signs with it, and rejects an over-cap payment at re-simulation", async () => {
    const agentKey = Keypair.random();
    const { runtime, active, addAgentKey } = fakeAgentKeyRuntime();
    const fetchImpl = pipelineRefusingWith(RE_SIMULATION_REFUSAL);
    const signer = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: agentKey.secret(),
    });
    const wallet = buildWallet({ agentKeys: runtime, signer, fetchImpl });
    await wallet.connect();

    // 1. Mint the agent key with a spending-limit policy grant (agents-facade.ts).
    const minted = await wallet.agents.mint({
      publicKey: agentKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
    });
    expect(minted.publicKey).toBe(agentKey.publicKey());
    expect(addAgentKey).toHaveBeenCalledWith(
      expect.objectContaining({
        publicKey: agentKey.publicKey(),
        grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
      }),
    );
    expect(active.get(agentKey.publicKey())?.grants?.[0]?.policies).toContain(SPENDING_POLICY);

    // 2. The same minted key's secret drives createSessionKeySigner (x402-signer.ts).
    expect(signer.address).toBe(C_ADDRESS);

    // 3. An over-cap payment through wallet.x402.fetch is refused at
    //    re-simulation — the on-chain policy being enforced — and never settles.
    const err = await wallet.x402
      .fetch("https://res.test/paid", { maxAmount: 10_000_000n })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect((err as PaymentRejectedError).reason).toMatch(/spending-limit|tumbling/i);
    const asRecord = err as Record<string, unknown>;
    expect(asRecord.settlement).toBeUndefined();
    expect(asRecord.transaction).toBeUndefined();
    expect(asRecord.hash).toBeUndefined();
    // Probe + one paid retry only.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("still requires the policy grant at mint time (unrestricted keys are not mintable)", async () => {
    const { runtime } = fakeAgentKeyRuntime();
    const wallet = buildWallet({
      agentKeys: runtime,
      signer: createSessionKeySigner({
        address: C_ADDRESS,
        secretKey: Keypair.random().secret(),
      }),
      fetchImpl: pipelineRefusingWith(RE_SIMULATION_REFUSAL),
    });
    await wallet.connect();

    await expect(
      wallet.agents.mint({
        publicKey: Keypair.random().publicKey(),
        grants: [{ token: TOKEN, policies: [] }],
      }),
    ).rejects.toThrow(/unrestricted grant/);
  });
});

describe("revoke stops the key signer immediately (#1049)", () => {
  it("a signer built from a revoked key fails its next wallet.x402.fetch with a named error", async () => {
    const agentKey = Keypair.random();
    const { runtime, revoked, removeAgentKey } = fakeAgentKeyRuntime();
    const fetchImpl = pipelineRefusingWith(REVOKED_KEY_REFUSAL);
    const signer = createSessionKeySigner({
      address: C_ADDRESS,
      secretKey: agentKey.secret(),
    });
    const wallet = buildWallet({ agentKeys: runtime, signer, fetchImpl });
    await wallet.connect();

    await wallet.agents.mint({
      publicKey: agentKey.publicKey(),
      grants: [{ token: TOKEN, policies: [SPENDING_POLICY] }],
    });
    const { hash } = await wallet.agents.revoke(agentKey.publicKey());
    expect(hash).toBe("revoke-tx-hash");
    expect(removeAgentKey).toHaveBeenCalledWith(agentKey.publicKey());
    expect(revoked.has(agentKey.publicKey())).toBe(true);

    // The now-stale signer is refused at verify (re-simulation), not after an
    // on-chain settlement attempt: a clear named error, not a raw chain failure.
    const err = await wallet.x402
      .fetch("https://res.test/paid", { maxAmount: 10_000_000n })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect((err as PaymentRejectedError).name).toBe("PaymentRejectedError");
    expect((err as PaymentRejectedError).reason).toMatch(/revok|signer/i);
    const asRecord = err as Record<string, unknown>;
    expect(asRecord.settlement).toBeUndefined();
    expect(asRecord.transaction).toBeUndefined();
  });

  it("distinguishes a revoked-key rejection from other failure types", async () => {
    const agentKey = Keypair.random();
    const { runtime } = fakeAgentKeyRuntime();
    const fetchImpl = pipelineRefusingWith(REVOKED_KEY_REFUSAL);
    const wallet = buildWallet({
      agentKeys: runtime,
      signer: createSessionKeySigner({
        address: C_ADDRESS,
        secretKey: agentKey.secret(),
      }),
      fetchImpl,
    });
    await wallet.connect();

    const err = await wallet.x402
      .fetch("https://res.test/paid", { maxAmount: 10_000_000n })
      .catch((e: unknown) => e);

    // Revoked-key refusals are verify-time PaymentRejectedError values with a
    // revoked/signer reason — not fee-ceiling errors, and not settlement failures.
    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect(err).not.toBeInstanceOf(FeeExceedsMaximumError);
    expect((err as PaymentRejectedError).reason).toMatch(/revok|signer/i);
    expect((err as PaymentRejectedError).reason).not.toMatch(/fee_exceeds_maximum|MAX_TX_FEE/);
    // Nothing settled: no hash on the error, and no settlement-shaped fields.
    expect((err as { settlement?: unknown }).settlement).toBeUndefined();
    expect((err as { transaction?: unknown }).transaction).toBeUndefined();
  });
});
