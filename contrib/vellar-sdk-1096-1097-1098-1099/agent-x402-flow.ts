// #1096: the whole session-key agent flow in one runnable file:
//   1. wallet.agents.mint attaches a spending-limit policy grant to a fresh
//      ed25519 agent key (website/content/docs/agent-tooling/agent-keys.md);
//   2. createSessionKeySigner signs with that key (website/content/docs/x402.md);
//   3. wallet.x402.fetch pays a 402-protected resource and gets a settlement.
//
// Everything the flow talks to is mocked: the passkey-admin runtime and the
// chain's signer list, the seller, the facilitator, and the Soroban RPC used
// for simulation. The mock facilitator still checks the real ed25519
// signature over the auth-entry preimage and enforces the policy budget, so
// the same failure modes as the real flow show up (over budget, revoked key,
// key never minted).
//
// Run the mocked version with:
//   npx vitest run contrib/vellar-sdk-1096-1097-1098-1099/agent-x402-flow.test.ts

import {
  Address,
  Keypair,
  Networks,
  StrKey,
  buildAuthorizationEntryPreimage,
  hash,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import type { AgentKeyRuntime, AgentPolicyGrant, MintAgentResult } from "../../src/agents-facade";
import { createVellarWallet, type VellarWallet } from "../../src/client";
import { createSessionKeySigner } from "../../src/x402-signer";
import type { FetchLike } from "../../src/x402-client";
import type { PaymentRequirements, X402Response } from "../../src/x402-types";
import {
  RECIPIENT,
  SIM_SOURCE,
  USDC_SAC,
  WALLET_C_ADDRESS,
  createMockBackend,
  createMockKit,
  createMockSac,
  isValidStellarAddress,
  withMockWebAuthnContext,
} from "./fakes";

export const SPENDING_LIMIT_POLICY = "CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR";
export const RESOURCE_URL = "https://api.example.com/v1/forecast";
const CAIP2_TESTNET = "stellar:testnet";

function toBase64Json(value: unknown): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))));
}

function fromBase64Json<T>(b64: string): T {
  const bin = atob(b64);
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))) as T;
}

// ── offline Soroban RPC ──────────────────────────────────────────────────────

/**
 * Replaces the two RPC calls wallet.x402.fetch makes (transaction build and
 * simulation, and getLatestLedger) with local stand-ins. The "simulated"
 * transaction carries one unsigned V1 auth entry for exactly the transfer
 * requested, so the SDK's auth-entry invocation check runs against real XDR.
 * Returns a function that puts the originals back.
 */
export function installOfflineSorobanRpc(latestLedger = 1_000_000): () => void {
  type Build = typeof AssembledTransaction.build;
  const target = AssembledTransaction as unknown as { build: Build };
  const originalBuild = target.build;
  const originalLatest = rpc.Server.prototype.getLatestLedger;

  target.build = (async (options: { contractId: string; method: string; args?: xdr.ScVal[] }) => {
    const args = options.args ?? [];
    const from = Address.fromScVal(args[0]!).toString();
    const entry = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: new Address(from).toScAddress(),
          nonce: xdr.Int64.fromString(String(Math.floor(Math.random() * 2 ** 31))),
          signatureExpirationLedger: 0,
          signature: xdr.ScVal.scvVoid(),
        }),
      ),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({
            contractAddress: new Address(options.contractId).toScAddress(),
            functionName: options.method,
            args,
          }),
        ),
        subInvocations: [],
      }),
    });
    const operation: { auth: xdr.SorobanAuthorizationEntry[] } = { auth: [entry] };
    return {
      built: {
        operations: [operation],
        // Stand-in envelope: the signed auth entries, which is all the mock
        // facilitator needs to verify and "settle".
        toXDR: () => toBase64Json(operation.auth.map((e) => e.toXDR("base64"))),
      },
    };
  }) as unknown as Build;
  rpc.Server.prototype.getLatestLedger = (async () => ({ sequence: latestLedger })) as never;

  return () => {
    target.build = originalBuild;
    rpc.Server.prototype.getLatestLedger = originalLatest;
  };
}

// ── mock chain: the wallet's signer list and policy budgets ──────────────────

export interface MockChainOptions {
  /** Budget per spending-limit policy contract, in the token's base units. */
  policyBudgets: Record<string, bigint>;
}

export function createMockChain(options: MockChainOptions) {
  const signers = new Map<string, AgentPolicyGrant[]>();
  const spent = new Map<string, bigint>();
  const revoked = new Set<string>();
  let n = 0;
  const txHash = () => (++n).toString(16).padStart(64, "0");

  /** The passkey-admin runtime wallet.agents calls. The passkey prompt is mocked away. */
  const runtime: AgentKeyRuntime = {
    async addAgentKey({ publicKey, grants }) {
      signers.set(publicKey, grants.map((g) => ({ token: g.token, policies: [...g.policies] })));
      revoked.delete(publicKey);
      return { hash: txHash() };
    },
    async removeAgentKey(publicKey) {
      signers.delete(publicKey);
      revoked.add(publicKey);
      return { hash: txHash() };
    },
  };

  function remaining(policy: string): bigint {
    return (options.policyBudgets[policy] ?? 0n) - (spent.get(policy) ?? 0n);
  }

  return { runtime, signers, spent, revoked, remaining, txHash };
}

export type MockChain = ReturnType<typeof createMockChain>;

// ── mock seller + facilitator ────────────────────────────────────────────────

function refusal(error: string, accepts: PaymentRequirements[]): Response {
  return new Response(JSON.stringify({ error }), {
    status: 402,
    headers: { "PAYMENT-REQUIRED": toBase64Json({ x402Version: 2, error, accepts }) },
  });
}

/** Reads the ed25519 signer and policy co-signers out of a signed V1 auth entry. */
function readSignatureMap(entry: xdr.SorobanAuthorizationEntry): {
  publicKey?: string;
  signature?: Buffer;
  policies: string[];
} {
  const out: { publicKey?: string; signature?: Buffer; policies: string[] } = { policies: [] };
  const outer = entry.credentials().address().signature();
  if (outer.switch().name !== "scvVec") return out;
  const map = outer.vec()?.[0];
  if (!map || map.switch().name !== "scvMap") return out;
  for (const item of map.map() ?? []) {
    const key = item.key().vec() ?? [];
    const kind = key[0]?.sym().toString();
    if (kind === "Ed25519") {
      out.publicKey = StrKey.encodeEd25519PublicKey(key[1]!.bytes());
      out.signature = item.val().vec()?.[1]?.bytes();
    } else if (kind === "Policy") {
      out.policies.push(Address.fromScVal(key[1]!).toString());
    }
  }
  return out;
}

export interface MockSellerOptions {
  chain: MockChain;
  /** Price per request, in base units of `asset`. */
  price: bigint;
  asset?: string;
  payTo?: string;
  networkPassphrase?: string;
}

/**
 * A fetch double for the seller and its facilitator. An unpaid request gets a
 * 402 challenge. A paid retry is verified the way the real facilitator's
 * re-simulation would judge it: the ed25519 signature must verify over the
 * auth-entry preimage, the key must still be a signer on the wallet, the token
 * must be granted, every policy in the grant must co-sign, and the spend must
 * fit the remaining policy budget. Only then is the payment "settled".
 */
export function createMockSeller(options: MockSellerOptions) {
  const asset = options.asset ?? USDC_SAC;
  const payTo = options.payTo ?? RECIPIENT;
  const passphrase = options.networkPassphrase ?? Networks.TESTNET;
  const requirements: PaymentRequirements = {
    scheme: "exact",
    network: CAIP2_TESTNET,
    asset,
    amount: options.price.toString(),
    payTo,
    maxTimeoutSeconds: 120,
    extra: { areFeesSponsored: true },
  };
  const settlements: Array<{ transaction: string; payer: string; agentKey: string; amount: bigint }> = [];
  const requests: string[] = [];

  function verifyAndSettle(paymentHeader: string): Response {
    const payment = fromBase64Json<{ payload: { transaction: string } }>(paymentHeader);
    const entries = fromBase64Json<string[]>(payment.payload.transaction).map((e) =>
      xdr.SorobanAuthorizationEntry.fromXDR(e, "base64"),
    );
    const entry = entries[0];
    if (!entry) return refusal("invalid_payload: no auth entry", [requirements]);

    const creds = entry.credentials().address();
    const payer = Address.fromScAddress(creds.address()).toString();
    const call = entry.rootInvocation().function().contractFn();
    const token = Address.fromScAddress(call.contractAddress()).toString();
    const amount = BigInt(scValToNative(call.args()[2]!) as bigint);

    const { publicKey, signature, policies } = readSignatureMap(entry);
    if (!publicKey || !signature) return refusal("invalid_payload: no ed25519 signature", [requirements]);
    const preimage = buildAuthorizationEntryPreimage(entry, creds.signatureExpirationLedger(), passphrase);
    if (!Keypair.fromPublicKey(publicKey).verify(hash(preimage.toXDR()), signature)) {
      return refusal("re-simulation rejected: invalid signature", [requirements]);
    }

    const grants = options.chain.signers.get(publicKey);
    if (!grants) {
      const why = options.chain.revoked.has(publicKey) ? "key revoked" : "key was never added";
      return refusal(`re-simulation rejected: signer is not authorized on this account (${why})`, [requirements]);
    }
    const grant = grants.find((g) => g.token === token);
    if (!grant) return refusal(`re-simulation rejected: signer has no grant for token ${token}`, [requirements]);
    for (const policy of grant.policies) {
      if (!policies.includes(policy)) {
        return refusal(`re-simulation rejected: required policy ${policy} did not co-sign`, [requirements]);
      }
      if (amount > options.chain.remaining(policy)) {
        return refusal(
          `re-simulation rejected: spending-limit policy exceeded (remaining ${options.chain.remaining(policy)}, requested ${amount})`,
          [requirements],
        );
      }
    }

    for (const policy of grant.policies) {
      options.chain.spent.set(policy, (options.chain.spent.get(policy) ?? 0n) + amount);
    }
    const transaction = options.chain.txHash();
    settlements.push({ transaction, payer, agentKey: publicKey, amount });
    return new Response(JSON.stringify({ forecast: "sunny", paidWith: transaction }), {
      status: 200,
      headers: {
        "content-type": "application/json",
        "PAYMENT-RESPONSE": toBase64Json({ success: true, transaction, payer, network: CAIP2_TESTNET }),
      },
    });
  }

  const fetchImpl: FetchLike = async (url, init) => {
    requests.push(url);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const paymentHeader = headers["PAYMENT-SIGNATURE"];
    if (!paymentHeader) {
      return new Response("{}", {
        status: 402,
        headers: { "PAYMENT-REQUIRED": toBase64Json({ x402Version: 2, error: "Payment required", accepts: [requirements] }) },
      });
    }
    return verifyAndSettle(paymentHeader);
  };

  return { fetchImpl, requirements, settlements, requests };
}

// ── the flow ─────────────────────────────────────────────────────────────────

export interface AgentFlowOptions {
  /** On-chain budget for the spending-limit policy, in base units. */
  budget?: bigint;
  /** Seller price per request, in base units. */
  price?: bigint;
  /** The agent's keypair. Generated when omitted; the SDK never sees the secret. */
  agentKey?: Keypair;
}

/**
 * Builds the wallet handle the way an agent host would: the agent keypair is
 * generated up front, its signer goes into the x402 config, and the key is
 * attached to the wallet with a policy grant through wallet.agents.mint.
 */
export function createAgentFlow(options: AgentFlowOptions = {}) {
  const agentKey = options.agentKey ?? Keypair.random();
  const chain = createMockChain({ policyBudgets: { [SPENDING_LIMIT_POLICY]: options.budget ?? 5_000_000n } });
  const seller = createMockSeller({ chain, price: options.price ?? 1_000_000n });

  const wallet: VellarWallet = createVellarWallet({
    network: "testnet",
    appName: "Agent Flow Example",
    kit: createMockKit(),
    backend: createMockBackend(),
    sac: createMockSac(),
    isValidAddress: isValidStellarAddress,
    agentKeys: chain.runtime,
    x402: {
      signer: createSessionKeySigner({
        address: WALLET_C_ADDRESS,
        secretKey: agentKey.secret(),
        policies: [SPENDING_LIMIT_POLICY],
      }),
      simulationSourceAccount: SIM_SOURCE,
      rpcUrl: "https://soroban-testnet.stellar.org",
      fetchImpl: seller.fetchImpl,
    },
  });

  return {
    wallet,
    chain,
    seller,
    agentKey,
    /** Passkey-admin step: connect from the "browser" and mint the policy-bounded key. */
    async mint(expiresAt?: Date): Promise<MintAgentResult> {
      await withMockWebAuthnContext(() => wallet.connect());
      return wallet.agents.mint({
        publicKey: agentKey.publicKey(),
        grants: [{ token: USDC_SAC, policies: [SPENDING_LIMIT_POLICY] }],
        ...(expiresAt ? { expiresAt } : {}),
      });
    },
    /** Agent step: pay for the resource. No passkey involved. */
    pay(maxAmount = 2_000_000n): Promise<X402Response> {
      return wallet.x402.fetch(RESOURCE_URL, { maxAmount, allowedAssets: [USDC_SAC] });
    },
  };
}

export interface AgentFlowResult {
  minted: MintAgentResult;
  paid: boolean;
  settlement: X402Response["settlement"];
  body: unknown;
  remainingBudget: bigint;
}

/** mint → createSessionKeySigner → wallet.x402.fetch → settled, fully offline. */
export async function runAgentFlowExample(options: AgentFlowOptions = {}): Promise<AgentFlowResult> {
  const restore = installOfflineSorobanRpc();
  try {
    const flow = createAgentFlow(options);
    const minted = await flow.mint(new Date(Date.now() + 24 * 60 * 60 * 1000));
    const { response, paid, settlement } = await flow.pay();
    return {
      minted,
      paid,
      settlement,
      body: await response.json(),
      remainingBudget: flow.chain.remaining(SPENDING_LIMIT_POLICY),
    };
  } finally {
    restore();
  }
}
