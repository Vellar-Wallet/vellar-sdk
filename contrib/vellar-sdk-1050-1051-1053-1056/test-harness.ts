// Shared hermetic test fixtures for #1050, #1051, #1053, and #1056.
//
// Uses checksum-valid Stellar StrKey contract addresses (so `new Address(...)`
// succeeds in real Soroban XDR builders) and wires directly against the real
// SDK facades (`createVellarWallet`, `createAgentsFacade`, `createX402Client`).

import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { vi } from "vitest";
import type { AgentKeyRuntime, AgentPolicyGrant } from "../../src/agents-facade";
import { b64, PAYTO, SIM_SOURCE, TOKEN } from "../../src/x402-test-fixtures";

// Checksum-valid Stellar StrKey contract addresses used across the suite.
export const WALLET_ADDRESS = "CAFIATCEAZJTGQQKFL3N2YB6VMCUN2UYX4QD5A3FALDRU7UJJ6OWBKOW";
export const USDC_TOKEN = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
export const OTHER_TOKEN = TOKEN; // CBIN4HTPJM2QLJ32DTRO6OCLIMM7TR7D74JDIPVQYLNYGL7SBWOXH5ND
export const SPENDING_LIMIT_POLICY =
  "CC24EVD6SD7WF2U4GSIBGU7V6LCN3MLZOJZAZCRQNDS3X6KYIL45K2E3";
export const VERIFIED_ONLY_POLICY =
  "CBLFMVSWKZLFMVSWKZLFMVSWKZLFMVSWKZLFMVSWKZLFMVSWKZLFM6WX";
export const PAYEE_ADDRESS = PAYTO;
export const SIMULATION_SOURCE = SIM_SOURCE;

export const SETTLED_TX_HASH =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

/** Build a valid unsigned V1 Soroban auth entry for a SEP-41 `transfer`. */
export function unsignedTransferAuthEntry(opts: {
  wallet?: string;
  token: string;
  payTo?: string;
  amount: bigint;
}): xdr.SorobanAuthorizationEntry {
  const wallet = opts.wallet ?? WALLET_ADDRESS;
  const payTo = opts.payTo ?? PAYEE_ADDRESS;
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(wallet).toScAddress(),
        nonce: xdr.Int64.fromString("1"),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(opts.token).toScAddress(),
          functionName: "transfer",
          args: [
            nativeToScVal(wallet, { type: "address" }),
            nativeToScVal(payTo, { type: "address" }),
            nativeToScVal(opts.amount, { type: "i128" }),
          ],
        }),
      ),
      subInvocations: [],
    }),
  });
}

/** Decode the `Vec[Map[SignerKey -> Signature]]` entries from a signed V1 auth entry. */
export function signatureMapOf(signedXdr: string): xdr.ScMapEntry[] {
  const entry = xdr.SorobanAuthorizationEntry.fromXDR(signedXdr, "base64");
  return entry.credentials().address().signature().vec()![0]!.map()!;
}

/** Extract the raw Ed25519 public key bytes and Policy contract addresses from a signature map. */
export function inspectSignatureMap(signedXdr: string): {
  ed25519RawPublicKey: Uint8Array | undefined;
  policyAddresses: string[];
  keyVariants: string[];
} {
  const entries = signatureMapOf(signedXdr);
  let ed25519RawPublicKey: Uint8Array | undefined;
  const policyAddresses: string[] = [];
  const keyVariants: string[] = [];

  for (const item of entries) {
    const keyVec = item.key().vec()!;
    const variant = keyVec[0]!.sym().toString();
    keyVariants.push(variant);
    if (variant === "Ed25519") {
      ed25519RawPublicKey = new Uint8Array(keyVec[1]!.bytes());
    } else if (variant === "Policy") {
      policyAddresses.push(Address.fromScVal(keyVec[1]!).toString());
    }
  }

  return { ed25519RawPublicKey, policyAddresses, keyVariants };
}

export interface RecordedGrant {
  publicKey: string;
  grants: AgentPolicyGrant[];
  expirationSeconds?: number;
  store: "persistent" | "temporary";
}

/**
 * In-memory mock of `AgentKeyRuntime` tracking active signers, their on-chain
 * `SignerLimits` (token -> policies), revoked keys, and an ordered event log.
 */
export function createMockAgentKeyRuntime() {
  const active = new Map<string, RecordedGrant>();
  const revoked = new Set<string>();
  const events: string[] = [];
  let mintCounter = 0;
  let revokeCounter = 0;

  const addAgentKey = vi.fn<AgentKeyRuntime["addAgentKey"]>(async (input) => {
    mintCounter += 1;
    events.push(`mint:${input.publicKey}`);
    active.set(input.publicKey, {
      publicKey: input.publicKey,
      grants: input.grants.map((g) => ({ token: g.token, policies: [...g.policies] })),
      ...(input.expirationSeconds !== undefined
        ? { expirationSeconds: input.expirationSeconds }
        : {}),
      store: input.store,
    });
    revoked.delete(input.publicKey);
    return { hash: `mint-tx-hash-${mintCounter}` };
  });

  const removeAgentKey = vi.fn<AgentKeyRuntime["removeAgentKey"]>(async (publicKey) => {
    revokeCounter += 1;
    events.push(`revoke:${publicKey}`);
    active.delete(publicKey);
    revoked.add(publicKey);
    return { hash: `revoke-tx-hash-${revokeCounter}` };
  });

  const resume = vi.fn<NonNullable<AgentKeyRuntime["resume"]>>(async () => {});

  const runtime: AgentKeyRuntime = { addAgentKey, removeAgentKey, resume };
  return { runtime, active, revoked, events, addAgentKey, removeAgentKey, resume };
}

/** Mocked PasskeyKit / WalletBackend / SacClient for `createVellarWallet`. */
export function createMockWalletDeps(contractId = WALLET_ADDRESS) {
  const kit = {
    createWallet: vi.fn(async () => ({
      keyIdBase64: "passkey-key-1",
      contractId,
      signedTx: "signed-deploy-xdr",
    })),
    connectWallet: vi.fn(async () => ({
      keyIdBase64: "passkey-key-1",
      contractId,
    })),
    sign: vi.fn(async (tx: unknown) => tx),
    wallet: undefined,
  };
  const backend = {
    submitWalletCreation: vi.fn(async () => ({ sessionId: "sess-1" })),
    lookupContractId: vi.fn(async () => ({ contractId, sessionId: "sess-2" })),
    submitTransaction: vi.fn(async () => ({ hash: "wallet-tx-hash" })),
  };
  const sac = {
    getSACClient: vi.fn(() => ({
      transfer: vi.fn(async () => "built-transfer-xdr"),
    })),
  };
  return { kit, backend, sac };
}

/** Build a 200 OK resource response carrying an x402 v2 settlement header. */
export function responseSettled200(opts: {
  body?: unknown;
  transaction?: string;
  payer?: string;
  network?: string;
} = {}): Response {
  const settle = {
    success: true,
    transaction: opts.transaction ?? SETTLED_TX_HASH,
    payer: opts.payer ?? WALLET_ADDRESS,
    network: opts.network ?? "stellar:testnet",
  };
  return new Response(JSON.stringify(opts.body ?? { data: "unlocked" }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "PAYMENT-RESPONSE": b64(settle),
    },
  });
}
