// #1099: the full manual wiring createVellarWallet does for you, built from the
// three lower-level exports documented in website/content/docs/advanced.md:
// createPasskeyKitConnector, createPaymentClient and createSessionStore.
//
// Run the mocked version with:
//   npx vitest run contrib/vellar-sdk-1096-1097-1098-1099/manual-wiring.test.ts

import { WalletNotReadyError } from "../../src/client";
import { createPasskeyKitConnector, type PasskeyKitLike, type WalletBackend } from "../../src/passkeykit-connector";
import {
  createPaymentClient,
  type PaymentSubmitBackend,
  type PreparedPayment,
  type SacClientLike,
} from "../../src/payments-client";
import { createMemoryStorageAdapter, createSessionStore, type SessionStorageAdapter } from "../../src/session";
import type { TokenInfo } from "../../src/balances";
import type { PaymentReview } from "../../src/payments";
import type { Network, WalletSession } from "../../src/types";
import {
  USDC,
  RECIPIENT,
  createMockBackend,
  createMockKit,
  createMockSac,
  isValidStellarAddress,
  withMockWebAuthnContext,
  type MockBackend,
  type MockKit,
} from "./fakes";

export interface ManualWalletOptions {
  kit: PasskeyKitLike;
  backend: WalletBackend & PaymentSubmitBackend;
  sac: SacClientLike;
  network: Network;
  appName: string;
  isValidAddress: (address: string) => boolean;
  storage: SessionStorageAdapter;
}

export interface ManualPayInput {
  to: string;
  token: TokenInfo;
  amount: bigint;
}

/**
 * The same three pieces createVellarWallet composes, wired by hand. The kit is
 * shared by the connector (create/connect) and the payment client (sign), and
 * the session store is the single source of truth for "who is connected".
 */
export function createManualWallet(options: ManualWalletOptions) {
  const connector = createPasskeyKitConnector({
    kit: options.kit,
    backend: options.backend,
    network: options.network,
    appName: options.appName,
  });
  const payments = createPaymentClient({
    kit: options.kit,
    sac: options.sac,
    backend: options.backend,
    network: options.network,
    isValidAddress: options.isValidAddress,
  });
  const sessions = createSessionStore(options.storage);

  function requireSession(): WalletSession {
    const { session } = sessions.getState();
    if (!session) throw new WalletNotReadyError("Call create() or connect() before paying");
    return session;
  }

  return {
    connector,
    payments,
    sessions,

    async create(username?: string): Promise<WalletSession> {
      const session = await connector.createWallet({ network: options.network, username });
      await sessions.getState().start(session);
      return session;
    },

    async connect(): Promise<WalletSession> {
      const session = await connector.connectWallet(options.network);
      await sessions.getState().start(session);
      return session;
    },

    async disconnect(): Promise<void> {
      await sessions.getState().end();
    },

    /** Build and simulate; nothing is signed until `confirm()` is called. */
    async prepare(input: ManualPayInput): Promise<PreparedPayment> {
      const session = requireSession();
      const prepared = await payments.preparePayment({ from: session.accountId, ...input });
      await sessions.getState().touch();
      return prepared;
    },
  };
}

export type ManualWallet = ReturnType<typeof createManualWallet>;

export interface ManualWiringResult {
  created: WalletSession;
  connected: WalletSession;
  review: PaymentReview;
  hash: string;
  kitCalls: string[];
  submitted: MockBackend["submitted"];
}

export interface ManualWiringExampleOptions {
  kit?: MockKit;
  backend?: MockBackend;
  amount?: bigint;
  to?: string;
}

/**
 * create → disconnect → connect → prepare → confirm, against the mock kit,
 * backend and SAC from ./fakes. No passkey ceremony runs.
 */
export async function runManualWiringExample(
  options: ManualWiringExampleOptions = {},
): Promise<ManualWiringResult> {
  const kit = options.kit ?? createMockKit();
  const backend = options.backend ?? createMockBackend();
  const wallet = createManualWallet({
    kit,
    backend,
    sac: createMockSac(),
    network: "testnet",
    appName: "Manual Wiring Example",
    isValidAddress: isValidStellarAddress,
    storage: createMemoryStorageAdapter(),
  });

  return withMockWebAuthnContext(async () => {
    const created = await wallet.create("alice");
    await wallet.disconnect();
    const connected = await wallet.connect();

    const prepared = await wallet.prepare({
      to: options.to ?? RECIPIENT,
      token: USDC,
      amount: options.amount ?? 25_000_000n,
    });
    const { hash } = await prepared.confirm();

    return {
      created,
      connected,
      review: prepared.review,
      hash,
      kitCalls: [...kit.calls],
      submitted: backend.submitted,
    };
  });
}
