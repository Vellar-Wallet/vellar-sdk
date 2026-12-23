// Shared, hermetic stand-ins for the host-supplied pieces the four examples in
// this folder wire together: a PasskeyKit-shaped kit, the wallet backend, a
// SAC client, and the browser context the passkey connector checks for.
// Nothing here touches the network or runs a real WebAuthn ceremony.

import { StrKey } from "@stellar/stellar-sdk";
import type { PasskeyKitLike, WalletBackend } from "../../src/passkeykit-connector";
import type { PaymentSubmitBackend, SacClientLike } from "../../src/payments-client";
import type { TokenInfo } from "../../src/balances";

export const WALLET_C_ADDRESS = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
export const USDC_SAC = "CBIN4HTPJM2QLJ32DTRO6OCLIMM7TR7D74JDIPVQYLNYGL7SBWOXH5ND";
export const RECIPIENT = "GAN5MFH3GGAWH2UTO5DDOMDRQK6E32CE2GPAMPQT6KEHEPNHVBKJEF6A";
export const SIM_SOURCE = "GAJS3G2DMB25APEXHSR4SDHZFRZFAW5RTRWDQQ5R2L3AUJSKHQ2GKEPA";
export const KEY_ID = "bW9jay1rZXktaWQ";

export const USDC: TokenInfo = { symbol: "USDC", contractId: USDC_SAC, decimals: 7 };

export function isValidStellarAddress(address: string): boolean {
  return StrKey.isValidEd25519PublicKey(address) || StrKey.isValidContract(address);
}

export interface MockKitOptions {
  contractId?: string;
  keyId?: string;
  /** Make kit.sign fail, e.g. to simulate a dismissed passkey prompt. */
  signError?: Error;
  /** Make kit.createWallet fail, e.g. to simulate a cancelled registration. */
  createError?: Error;
}

export interface MockKit extends PasskeyKitLike {
  calls: string[];
}

/**
 * A PasskeyKit stand-in. `connectWallet` calls the connector's
 * `getContractId` the way the real kit does, so the backend lookup and its
 * server session id are exercised too.
 */
export function createMockKit(options: MockKitOptions = {}): MockKit {
  const contractId = options.contractId ?? WALLET_C_ADDRESS;
  const keyId = options.keyId ?? KEY_ID;
  const calls: string[] = [];
  let wallet: unknown;
  return {
    calls,
    get wallet() {
      return wallet;
    },
    async createWallet() {
      calls.push("kit.createWallet");
      if (options.createError) throw options.createError;
      wallet = { contractId };
      return { keyIdBase64: keyId, contractId, signedTx: "signed-deploy-xdr" };
    },
    async connectWallet(opts) {
      calls.push("kit.connectWallet");
      const resolved = (await opts?.getContractId?.(keyId)) ?? contractId;
      wallet = { contractId: resolved };
      return { keyIdBase64: keyId, contractId: resolved };
    },
    async sign(tx) {
      calls.push("kit.sign");
      if (options.signError) throw options.signError;
      return `signed(${String(tx)})`;
    },
  };
}

export interface MockBackendOptions {
  /** Make submitTransaction fail, e.g. to simulate a relayer outage. */
  submitError?: Error;
  /** What lookupContractId returns. Defaults to the wallet's mapping. */
  lookup?: { contractId: string; sessionId: string } | undefined;
}

export interface MockBackend extends WalletBackend, PaymentSubmitBackend {
  submitted: Array<{ signedXdr: string; network: string }>;
}

export function createMockBackend(options: MockBackendOptions = {}): MockBackend {
  const submitted: MockBackend["submitted"] = [];
  let n = 0;
  return {
    submitted,
    async submitWalletCreation() {
      return { sessionId: "server-session-create" };
    },
    async lookupContractId() {
      return "lookup" in options
        ? options.lookup
        : { contractId: WALLET_C_ADDRESS, sessionId: "server-session-connect" };
    },
    async submitTransaction(input) {
      if (options.submitError) throw options.submitError;
      submitted.push(input);
      n += 1;
      return { hash: n.toString(16).padStart(64, "0") };
    },
  };
}

export interface MockSac extends SacClientLike {
  transfers: Array<{ token: string; from: string; to: string; amount: bigint }>;
}

/** A SAC client whose build+simulate step succeeds unless `simulationError` is set. */
export function createMockSac(options: { simulationError?: Error } = {}): MockSac {
  const transfers: MockSac["transfers"] = [];
  return {
    transfers,
    getSACClient(token) {
      return {
        async transfer({ from, to, amount }) {
          if (options.simulationError) throw options.simulationError;
          transfers.push({ token, from, to, amount });
          return `transfer-xdr(${token}:${from}->${to}:${amount})`;
        },
      };
    },
  };
}

/**
 * Runs `fn` with a minimal `window` and `navigator.credentials` installed, so
 * the connector's browser guard passes in Node. Restores whatever was there
 * before, even if `fn` throws. The mock kit never calls WebAuthn itself; this
 * only stands in for the environment check.
 */
export async function withMockWebAuthnContext<T>(fn: () => Promise<T>): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: Object.getOwnPropertyDescriptor(g, "window"),
    navigator: Object.getOwnPropertyDescriptor(g, "navigator"),
  };
  Object.defineProperty(g, "window", { value: {}, configurable: true, writable: true });
  Object.defineProperty(g, "navigator", {
    value: { credentials: {} },
    configurable: true,
    writable: true,
  });
  try {
    return await fn();
  } finally {
    for (const key of ["window", "navigator"] as const) {
      const descriptor = saved[key];
      if (descriptor) Object.defineProperty(g, key, descriptor);
      else delete g[key];
    }
  }
}
