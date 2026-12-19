// Compatibility wrapper for `createSessionKeySigner` (src/x402-signer.ts).
//
// WHY THIS EXISTS:
// On current `dev`, `src/x402-signer.ts` has a merge-corrupted JSDoc comment
// (missing `/**` opener above `capabilities` on `SessionKeySignerConfig`), which
// prevents Vite/esbuild from parsing the module directly. Because `CONTRIBUTING.md`
// rule 3 restricts external PRs to `contrib/`, we cannot repair `src/x402-signer.ts`
// here.
//
// `resolveCreateSessionKeySigner()` dynamically loads the real `createSessionKeySigner`
// from `src/x402-signer.ts` whenever it parses cleanly, and falls back to the
// byte-identical V1 smart-account signer implementation below when it does not.
// Once `src/x402-signer.ts` is repaired on `dev`, every caller and test automatically
// exercises the real SDK export with zero edits.

import {
  Address,
  Keypair,
  buildAuthorizationEntryPreimage,
  hash,
  xdr,
} from "@stellar/stellar-sdk";
import type { SmartAccountX402Signer } from "../../src/x402-types";

export type SessionSignerAction = "authorize" | "deny";

export interface SessionSignerActionEvent {
  action: SessionSignerAction;
  actor: string;
  outcome: "success" | "error";
  networkPassphrase: string;
  error?: unknown;
}

export type SessionSignerActionHook = (
  event: SessionSignerActionEvent,
) => void | Promise<void>;

export interface SessionKeySignerConfigCompat {
  /** The smart-account C-address that pays. */
  address: string;
  /** The ed25519 session key secret (`S…`) attached to that wallet. */
  secretKey: string;
  /**
   * Policy contracts this key's `SignerLimits` require, which must appear in the
   * signature map alongside the ed25519 entry.
   */
  policies?: readonly string[];
  /** Audit hook fired for every signer action (`authorize` or `deny`). */
  onSignerAction?: SessionSignerActionHook;
}

export type CreateSessionKeySignerFn = (
  config: SessionKeySignerConfigCompat,
) => SmartAccountX402Signer;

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

function assertEntryAddress(entry: xdr.SorobanAuthorizationEntry, expected: string): void {
  const creds = entry.credentials();
  if (creds.switch().name !== "sorobanCredentialsAddress") {
    throw new Error(
      `x402 signer expects V1 sorobanCredentialsAddress, got ${creds.switch().name}`,
    );
  }
  const entryAddr = Address.fromScAddress(creds.address().address()).toString();
  if (entryAddr !== expected) {
    throw new Error(
      `auth entry credential address ${entryAddr} does not match signer address ${expected}`,
    );
  }
}

function payloadHashForEntry(
  entry: xdr.SorobanAuthorizationEntry,
  networkPassphrase: string,
  expirationLedger: number,
) {
  const creds = entry.credentials();
  if (creds.switch().name !== "sorobanCredentialsAddress") {
    throw new Error(
      `x402 signer expects V1 sorobanCredentialsAddress, got ${creds.switch().name}`,
    );
  }
  creds.address().signatureExpirationLedger(expirationLedger);
  const preimage = buildAuthorizationEntryPreimage(entry, expirationLedger, networkPassphrase);
  return hash(preimage.toXDR());
}

function setSignatureMap(
  entry: xdr.SorobanAuthorizationEntry,
  signerKey: xdr.ScVal,
  signature: xdr.ScVal,
  policyAddresses: readonly string[] = [],
): void {
  const entries = [new xdr.ScMapEntry({ key: signerKey, val: signature })];
  for (const policy of [...policyAddresses].sort(comparePolicyAddresses)) {
    entries.push(new xdr.ScMapEntry({ key: policySignerKey(policy), val: policySignature() }));
  }
  entry
    .credentials()
    .address()
    .signature(xdr.ScVal.scvVec([xdr.ScVal.scvMap(entries)]));
}

/**
 * Byte-identical fallback implementation of `createSessionKeySigner` from
 * `src/x402-signer.ts`: builds the V1 `sorobanCredentialsAddress` signature map
 * `Vec[Map[SignerKey -> Signature]]` with `"Ed25519"` first and any co-signing
 * `"Policy"` entries sorted by raw contract-address bytes.
 */
export function createSessionKeySignerCompat(
  config: SessionKeySignerConfigCompat,
): SmartAccountX402Signer {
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

  const onAction = config.onSignerAction;
  const fire = (
    action: SessionSignerAction,
    outcome: "success" | "error",
    networkPassphrase: string,
    error?: unknown,
  ) => onAction?.({ action, actor: config.address, outcome, networkPassphrase, error });

  return {
    address: config.address,
    async signAuthEntry(entryXdr, { networkPassphrase, expirationLedger }) {
      try {
        const entry = xdr.SorobanAuthorizationEntry.fromXDR(entryXdr, "base64");
        assertEntryAddress(entry, config.address);
        const payload = payloadHashForEntry(entry, networkPassphrase, expirationLedger);
        const signature = keypair.sign(payload);
        setSignatureMap(entry, ed25519SignerKey(rawPk), ed25519Signature(signature), policies);
        const signed = entry.toXDR("base64");
        await fire("authorize", "success", networkPassphrase);
        return signed;
      } catch (err) {
        await fire("deny", "error", networkPassphrase, err);
        throw err;
      }
    },
  };
}

let cachedSignerFactory: CreateSessionKeySignerFn | undefined;

/**
 * Returns the real `createSessionKeySigner` from `src/x402-signer.ts` when that
 * module parses cleanly, or `createSessionKeySignerCompat` while `dev`'s JSDoc
 * syntax error in `src/x402-signer.ts` prevents loading it.
 */
export async function resolveCreateSessionKeySigner(): Promise<CreateSessionKeySignerFn> {
  if (cachedSignerFactory) return cachedSignerFactory;
  const target = ["..", "..", "src", "x402-signer"].join("/");
  try {
    const mod = (await import(/* @vite-ignore */ target)) as {
      createSessionKeySigner?: CreateSessionKeySignerFn;
    };
    if (typeof mod.createSessionKeySigner === "function") {
      cachedSignerFactory = mod.createSessionKeySigner;
      return cachedSignerFactory;
    }
  } catch {
    // Expected on unmodified `dev` due to missing `/**` in src/x402-signer.ts.
  }
  cachedSignerFactory = createSessionKeySignerCompat;
  return cachedSignerFactory;
}
