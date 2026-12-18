/**
 * Issue #1031: Complete worked example wiring session.keyId persistence into a
 * kit for silent reconnect across a page reload.
 *
 * Demonstrates the full flow:
 *   1. create() → session.keyId is set
 *   2. Persist keyId (localStorage or createSessionStore)
 *   3. On a later page load, read keyId back
 *   4. Pass keyId into the kit constructor / resumeKitConnection
 *   5. connect() resumes silently without a WebAuthn prompt
 *
 * Two persistence strategies:
 *   - Browser localStorage (simple, no SDK dependency)
 *   - createSessionStore + SessionStorageAdapter (SDK-native)
 */

import type { WalletSession } from "../../src/types";

// ─── Minimal seams (mirrors the SDK's public types) ─────────────────────────

export interface KitLike {
  createWallet(app: string, user: string): Promise<{ keyIdBase64: string; contractId: string }>;
  connectWallet(opts?: {
    keyId?: string;
    getContractId?: (keyId: string) => Promise<string | undefined>;
  }): Promise<{ keyIdBase64: string; contractId: string }>;
  wallet?: unknown;
}

export interface StorageLike {
  load(): Promise<WalletSession | null>;
  save(session: WalletSession): Promise<void>;
  clear(): Promise<void>;
}

// ─── Strategy A: localStorage persistence ────────────────────────────────────

const LOCAL_STORAGE_KEY = "vellar.session.keyId";

export function persistKeyIdToLocalStorage(session: WalletSession): void {
  if (session.keyId) {
    globalThis.localStorage?.setItem(LOCAL_STORAGE_KEY, session.keyId);
  }
}

export function readKeyIdFromLocalStorage(): string | undefined {
  return globalThis.localStorage?.getItem(LOCAL_STORAGE_KEY) ?? undefined;
}

export function clearKeyIdFromLocalStorage(): void {
  globalThis.localStorage?.removeItem(LOCAL_STORAGE_KEY);
}

/**
 * Page-load reconnect using localStorage: read the persisted keyId and pass it
 * to the kit so connect() resumes silently.
 */
export async function reconnectWithLocalStorage(
  kit: KitLike,
  appName: string,
  network: "testnet" | "mainnet",
  backend: {
    lookupContractId(input: { keyId: string; network: string }): Promise<{ contractId: string; sessionId: string } | undefined>;
    submitWalletCreation(input: { keyId: string; contractId: string; network: string; signedTx: unknown }): Promise<{ sessionId: string }>;
  },
): Promise<WalletSession | null> {
  const keyId = readKeyIdFromLocalStorage();
  if (!keyId) return null;

  // Resume the kit connection silently (skips WebAuthn discovery).
  if (!kit.wallet) {
    await kit.connectWallet({ keyId });
  }

  // Resolve contractId through the backend lookup.
  const found = await backend.lookupContractId({ keyId, network });
  if (!found) return null;

  return {
    accountId: found.contractId,
    network,
    connected: true,
    authMethod: "passkey",
    createdAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString(),
    keyId,
    serverSessionId: found.sessionId,
  };
}

// ─── Strategy B: createSessionStore-based persistence ───────────────────────

export interface SessionStoreLike {
  getState(): { session: WalletSession | null; start(s: WalletSession): Promise<void> };
}

/**
 * Page-load reconnect using the SDK's session store: restore the persisted
 * session and resume the kit from its keyId.
 */
export async function reconnectWithSessionStore(
  store: SessionStoreLike,
  kit: KitLike,
  network: "testnet" | "mainnet",
  backend: {
    lookupContractId(input: { keyId: string; network: string }): Promise<{ contractId: string; sessionId: string } | undefined>;
    submitWalletCreation(input: { keyId: string; contractId: string; network: string; signedTx: unknown }): Promise<{ sessionId: string }>;
  },
): Promise<WalletSession | null> {
  // The store's restore() loads from the storage adapter.
  const state = store.getState();
  const session = state.session;
  if (!session?.keyId) return null;

  // Resume the kit connection silently.
  if (!kit.wallet) {
    await kit.connectWallet({ keyId: session.keyId });
  }

  return session;
}

// ─── Full create → persist → reload → reconnect flow ────────────────────────

export interface FullFlowDeps {
  kit: KitLike;
  storage: StorageLike;
  backend: {
    lookupContractId(input: { keyId: string; network: string }): Promise<{ contractId: string; sessionId: string } | undefined>;
    submitWalletCreation(input: { keyId: string; contractId: string; network: string; signedTx: unknown }): Promise<{ sessionId: string }>;
  };
  appName: string;
  network: "testnet" | "mainnet";
}

/**
 * Complete worked example: create a wallet, persist its keyId, simulate a
 * page reload, and reconnect silently.
 */
export async function fullCreatePersistReloadReconnect(deps: FullFlowDeps): Promise<{
  created: WalletSession;
  reconnected: WalletSession | null;
}> {
  const { kit, storage, backend, appName, network } = deps;

  // ── Step 1: create ──────────────────────────────────────────────────────
  const { keyIdBase64, contractId } = await kit.createWallet(appName, "alice");
  const { sessionId } = await backend.submitWalletCreation({
    keyId: keyIdBase64,
    contractId,
    network,
    signedTx: "deploy-xdr",
  });

  const created: WalletSession = {
    accountId: contractId,
    network,
    connected: true,
    authMethod: "passkey",
    createdAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString(),
    keyId: keyIdBase64,
    serverSessionId: sessionId,
  };

  // ── Step 2: persist keyId ───────────────────────────────────────────────
  await storage.save(created);

  // ── Step 3: simulate page reload (kit is fresh, storage survives) ───────
  const reloadedKit: KitLike = {
    createWallet: kit.createWallet,
    connectWallet: kit.connectWallet,
    wallet: undefined,
  };

  // ── Step 4: read persisted session and reconnect silently ───────────────
  const persisted = await storage.load();
  if (!persisted?.keyId) return { created, reconnected: null };

  if (!reloadedKit.wallet) {
    await reloadedKit.connectWallet({ keyId: persisted.keyId });
  }

  const found = await backend.lookupContractId({ keyId: persisted.keyId, network });
  const reconnected: WalletSession = {
    accountId: found?.contractId ?? persisted.accountId,
    network,
    connected: true,
    authMethod: "passkey",
    createdAt: persisted.createdAt,
    lastActiveAt: new Date().toISOString(),
    keyId: persisted.keyId,
    ...(found?.sessionId !== undefined && { serverSessionId: found.sessionId }),
  };

  return { created, reconnected };
}

// ─── In-memory storage adapter (for tests / Node) ───────────────────────────

export function createMemoryStorage(seed: WalletSession | null = null): StorageLike {
  let stored: WalletSession | null = seed;
  return {
    async load() {
      return stored;
    },
    async save(session: WalletSession) {
      stored = session;
    },
    async clear() {
      stored = null;
    },
  };
}
