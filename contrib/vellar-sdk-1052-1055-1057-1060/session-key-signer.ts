// Shared V1 smart-account session-key signer and test harness for the
// #1052 / #1055 / #1057 agent-key x402 suites.
//
// Why a local mirror of `createSessionKeySigner`:
// `src/x402-signer.ts` on unmodified `dev` has a broken JSDoc comment at line
// 231 (missing `/**` opener before `capabilities`), which prevents esbuild /
// Vitest / tsc from parsing that file. Because external contributor PRs may
// only touch `contrib/` (CONTRIBUTING.md rule 3), this helper reproduces the
// exact V1 `sorobanCredentialsAddress` signature-map encoding from
// `src/x402-signer.ts` (`Vec[Map[SignerKey::Ed25519 -> Signature::Ed25519,
// SignerKey::Policy -> Signature::Policy]]`, sorted in ScVal order) and
// satisfies the real `SmartAccountX402Signer` interface from `src/x402-types`.
// Once `src/x402-signer.ts:231` is repaired, callers can swap this import for
// `createSessionKeySigner` from `../../src/x402-signer` with no behavior change.

import {
  Address,
  Keypair,
  StrKey,
  buildAuthorizationEntryPreimage,
  hash,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import { base64ToUtf8 } from "../../src/x402-guards";
import {
  CAIP2_TESTNET,
  C_ADDRESS,
  PAYTO,
  TOKEN,
  b64,
} from "../../src/x402-test-fixtures";
import type { SmartAccountX402Signer } from "../../src/x402-types";

type ScvBytesInput = Parameters<typeof xdr.ScVal.scvBytes>[0];

const scvBytes = (value: Uint8Array): xdr.ScVal =>
  xdr.ScVal.scvBytes(value as unknown as ScvBytesInput);

function isContractAddress(address: string): boolean {
  return typeof address === "string" && address.startsWith("C") && address.length === 56;
}

function ed25519SignerKey(rawPk: Uint8Array): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Ed25519"), scvBytes(rawPk)]);
}

function ed25519Signature(sig: Uint8Array): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Ed25519"), scvBytes(sig)]);
}

function policySignerKey(policyAddress: string): xdr.ScVal {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("Policy"),
    new Address(policyAddress).toScVal(),
  ]);
}

function policySignature(): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Policy")]);
}

function comparePolicyAddresses(a: string, b: string): number {
  const ab = new Address(a).toBuffer();
  const bb = new Address(b).toBuffer();
  for (let i = 0; i < Math.min(ab.length, bb.length); i++) {
    const diff = (ab[i] ?? 0) - (bb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return ab.length - bb.length;
}

export interface SessionKeySignerConfig {
  /** Smart-account C-address that pays. */
  address: string;
  /** Ed25519 session-key secret (`S…`) attached to that wallet. */
  secretKey: string;
  /** Policy contract ids (`C…`) required by this key's `SignerLimits`. */
  policies?: readonly string[];
}

/**
 * V1 smart-account ed25519 session-key signer, byte-identical to
 * `createSessionKeySigner` in `src/x402-signer.ts`.
 */
export function createSessionKeySigner(config: SessionKeySignerConfig): SmartAccountX402Signer {
  const keypair = Keypair.fromSecret(config.secretKey);
  const rawPk = keypair.rawPublicKey();
  if (!isContractAddress(config.address)) {
    throw new Error(`session-key signer address must be a contract (C…): got ${config.address}`);
  }
  const policies = config.policies ?? [];
  for (const policy of policies) {
    if (!isContractAddress(policy)) {
      throw new Error(`policy address must be a contract (C…): got ${policy}`);
    }
  }

  return {
    address: config.address,
    async signAuthEntry(entryXdr, { networkPassphrase, expirationLedger }) {
      const entry = xdr.SorobanAuthorizationEntry.fromXDR(entryXdr, "base64");
      const creds = entry.credentials();
      if (creds.switch().name !== "sorobanCredentialsAddress") {
        throw new Error(
          `x402 signer expects V1 sorobanCredentialsAddress, got ${creds.switch().name}`,
        );
      }
      const entryAddr = Address.fromScAddress(creds.address().address()).toString();
      if (entryAddr !== config.address) {
        throw new Error(
          `auth entry credential address ${entryAddr} does not match signer address ${config.address}`,
        );
      }

      creds.address().signatureExpirationLedger(expirationLedger);
      const preimage = buildAuthorizationEntryPreimage(entry, expirationLedger, networkPassphrase);
      const payloadHash = hash(preimage.toXDR());
      const signature = keypair.sign(payloadHash);

      const mapEntries = [
        new xdr.ScMapEntry({
          key: ed25519SignerKey(rawPk),
          val: ed25519Signature(signature),
        }),
      ];
      for (const policy of [...policies].sort(comparePolicyAddresses)) {
        mapEntries.push(
          new xdr.ScMapEntry({ key: policySignerKey(policy), val: policySignature() }),
        );
      }
      creds.address().signature(xdr.ScVal.scvVec([xdr.ScVal.scvMap(mapEntries)]));
      return entry.toXDR("base64");
    },
  };
}

/** Build a valid unsigned V1 auth entry for `transfer(payer, payTo, amount)`. */
export function unsignedAuthEntry(opts: {
  amount: bigint;
  payer?: string;
  token?: string;
  payTo?: string;
}): xdr.SorobanAuthorizationEntry {
  const payer = opts.payer ?? C_ADDRESS;
  const token = opts.token ?? TOKEN;
  const payTo = opts.payTo ?? PAYTO;
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(payer).toScAddress(),
        nonce: xdr.Int64.fromString("1"),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(token).toScAddress(),
          functionName: "transfer",
          args: [
            nativeToScVal(payer, { type: "address" }),
            nativeToScVal(payTo, { type: "address" }),
            nativeToScVal(opts.amount, { type: "i128" }),
          ],
        }),
      ),
      subInvocations: [],
    }),
  });
}

export interface DecodedSignedPaymentHeader {
  /** The ed25519 public key (`G…`) that signed the auth entry. */
  publicKey: string;
  /** Policy contract ids (`C…`) co-signing the auth entry in the signature map. */
  policies: string[];
  /** Transfer amount from `accepted.amount`, parsed as bigint. */
  amount: bigint;
  /** Token contract id (`C…`) from `accepted.asset`. */
  token: string;
  /** Payer smart-account C-address from the auth entry credentials. */
  payer: string;
}

/**
 * Decode a `PAYMENT-SIGNATURE` header produced by `x402-client.ts` (when
 * `built.toXDR()` serializes the signed `SorobanAuthorizationEntry`) and
 * extract the actual signing ed25519 public key and attached policy co-signers
 * from the real Soroban `ScVal` signature map.
 */
export function extractSignedAuthDetails(paymentSignatureHeader: string): DecodedSignedPaymentHeader {
  const parsed = JSON.parse(base64ToUtf8(paymentSignatureHeader)) as {
    accepted: { asset: string; amount: string };
    payload: { transaction: string };
  };
  const entry = xdr.SorobanAuthorizationEntry.fromXDR(parsed.payload.transaction, "base64");
  const creds = entry.credentials().address();
  const payer = Address.fromScAddress(creds.address()).toString();
  const sigVec = creds.signature().vec();
  if (!sigVec || sigVec.length === 0) {
    throw new Error("signed auth entry has an empty signature vector");
  }
  const mapEntries = sigVec[0]?.map();
  if (!mapEntries) {
    throw new Error("signed auth entry signature vector does not contain a map");
  }

  let publicKey: string | undefined;
  const policies: string[] = [];

  for (const mapEntry of mapEntries) {
    const keyVec = mapEntry.key().vec();
    if (!keyVec || keyVec.length < 2) continue;
    const variant = keyVec[0]!.sym().toString();
    if (variant === "Ed25519") {
      publicKey = StrKey.encodeEd25519PublicKey(keyVec[1]!.bytes());
    } else if (variant === "Policy") {
      policies.push(Address.fromScVal(keyVec[1]!).toString());
    }
  }

  if (!publicKey) {
    throw new Error("signed auth entry signature map carried no Ed25519 signer key");
  }

  return {
    publicKey,
    policies,
    amount: BigInt(parsed.accepted.amount),
    token: parsed.accepted.asset,
    payer,
  };
}

/** Build an HTTP 200 settled response carrying a valid `X-PAYMENT-RESPONSE` header. */
export function settledResponse(opts: {
  txHash: string;
  payer?: string;
  body?: unknown;
}): Response {
  return new Response(JSON.stringify(opts.body ?? { unlocked: true }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "X-PAYMENT-RESPONSE": b64({
        success: true,
        transaction: opts.txHash,
        payer: opts.payer ?? C_ADDRESS,
        network: CAIP2_TESTNET,
      }),
    },
  });
}

/** Deterministic 64-char hex transaction hash generator for tests. */
export function makeTxHash(seq: number): string {
  return seq.toString(16).padStart(64, "a");
}

/** Extract the i128 transfer amount from `AssembledTransaction.build` args. */
export function amountFromBuildArgs(args: unknown): bigint {
  if (!Array.isArray(args) || args.length < 3) {
    throw new Error("expected transfer(from, to, amount) args");
  }
  const amountVal = args[2] as xdr.ScVal;
  const parts = amountVal.i128();
  const hi = BigInt(parts.hi().toString());
  const lo = BigInt(parts.lo().toString());
  return (hi << 64n) + lo;
}

/**
 * Create a mock `AssembledTransaction.build` implementation whose `built.toXDR()`
 * serializes the signed `SorobanAuthorizationEntry`, allowing the mocked
 * facilitator to verify the exact ed25519 key and policy co-signers that signed
 * each request.
 */
export function mockAssembledBuild(opts: { payer?: string; token?: string; payTo?: string } = {}) {
  return async (params: { args?: unknown }) => {
    const amount = amountFromBuildArgs(params.args);
    const auth = [unsignedAuthEntry({ ...opts, amount })];
    const built = {
      operations: [{ auth }],
      toXDR: () => built.operations[0]!.auth[0]!.toXDR("base64"),
    };
    return { built } as never;
  };
}

/** Extract a header value from `RequestInit.headers` regardless of casing. */
export function readPaymentSignatureHeader(init?: RequestInit): string | undefined {
  const headers = init?.headers;
  if (!headers) return undefined;
  if (headers instanceof Headers) {
    return headers.get("PAYMENT-SIGNATURE") ?? headers.get("payment-signature") ?? undefined;
  }
  if (Array.isArray(headers)) {
    const match = headers.find(([k]) => k.toLowerCase() === "payment-signature");
    return match?.[1];
  }
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === "payment-signature") return v;
  }
  return undefined;
}
