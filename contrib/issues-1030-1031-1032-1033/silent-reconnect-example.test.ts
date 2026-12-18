/**
 * Issue #1031: Unit tests for the silent reconnect worked example.
 *
 * Covers the happy path (create → persist → reload → silent reconnect) and the
 * key failure mode (no persisted keyId → cannot reconnect silently).
 */

import { describe, expect, it, vi } from "vitest";
import {
  createMemoryStorage,
  fullCreatePersistReloadReconnect,
  persistKeyIdToLocalStorage,
  readKeyIdFromLocalStorage,
  clearKeyIdFromLocalStorage,
  reconnectWithSessionStore,
  type KitLike,
} from "./silent-reconnect-example";
import type { WalletSession } from "../../src/types";

function fakeKit(): KitLike {
  return {
    createWallet: vi.fn().mockResolvedValue({
      keyIdBase64: "key-abc",
      contractId: "CCONTRACT",
    }),
    connectWallet: vi.fn().mockImplementation(async (opts?: { keyId?: string }) => {
      return { keyIdBase64: opts?.keyId ?? "key-abc", contractId: "CCONTRACT" };
    }),
    wallet: undefined,
  };
}

function fakeBackend() {
  return {
    submitWalletCreation: vi.fn().mockResolvedValue({ sessionId: "sess-1" }),
    lookupContractId: vi
      .fn()
      .mockResolvedValue({ contractId: "CCONTRACT", sessionId: "sess-2" }),
  };
}

describe("silent reconnect worked example (#1031)", () => {
  it("full flow: create → persist → reload → silent reconnect", async () => {
    const kit = fakeKit();
    const storage = createMemoryStorage();
    const backend = fakeBackend();

    const { created, reconnected } = await fullCreatePersistReloadReconnect({
      kit,
      storage,
      backend,
      appName: "Vellar",
      network: "testnet",
    });

    // Created session has the keyId.
    expect(created.keyId).toBe("key-abc");
    expect(created.accountId).toBe("CCONTRACT");
    expect(created.connected).toBe(true);

    // Reconnected session is valid and uses the same keyId.
    expect(reconnected).not.toBeNull();
    expect(reconnected!.keyId).toBe("key-abc");
    expect(reconnected!.accountId).toBe("CCONTRACT");
    expect(reconnected!.connected).toBe(true);

    // The kit's connectWallet was called with the keyId (silent path).
    expect(kit.connectWallet).toHaveBeenCalledWith({ keyId: "key-abc" });
  });

  it("returns null when no keyId is persisted in the session store", async () => {
    const kit = fakeKit();
    const backend = fakeBackend();

    const mockStore = {
      getState: () => ({
        session: null,
        start: vi.fn(),
      }),
    };

    const result = await reconnectWithSessionStore(mockStore, kit, "testnet", backend);
    expect(result).toBeNull();
  });

  it("localStorage persistence round-trips the keyId", () => {
    // Simulate localStorage for the test environment.
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });

    const session: WalletSession = {
      accountId: "CCONTRACT",
      network: "testnet",
      connected: true,
      authMethod: "passkey",
      createdAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
      keyId: "key-local",
    };

    persistKeyIdToLocalStorage(session);
    expect(readKeyIdFromLocalStorage()).toBe("key-local");

    clearKeyIdFromLocalStorage();
    expect(readKeyIdFromLocalStorage()).toBeUndefined();

    vi.unstubAllGlobals();
  });

  it("session store reconnect resumes silently with persisted keyId", async () => {
    const kit = fakeKit();
    const backend = fakeBackend();
    const persisted: WalletSession = {
      accountId: "CCONTRACT",
      network: "testnet",
      connected: true,
      authMethod: "passkey",
      createdAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
      keyId: "key-store",
    };

    const mockStore = {
      getState: () => ({
        session: persisted,
        start: vi.fn(),
      }),
    };

    const result = await reconnectWithSessionStore(mockStore, kit, "testnet", backend);

    expect(result).not.toBeNull();
    expect(result!.keyId).toBe("key-store");
    expect(kit.connectWallet).toHaveBeenCalledWith({ keyId: "key-store" });
  });

  it("session store reconnect returns null when session has no keyId", async () => {
    const kit = fakeKit();
    const backend = fakeBackend();
    const noKeyId: WalletSession = {
      accountId: "CCONTRACT",
      network: "testnet",
      connected: true,
      authMethod: "passkey",
      createdAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
      // no keyId
    };

    const mockStore = {
      getState: () => ({
        session: noKeyId,
        start: vi.fn(),
      }),
    };

    const result = await reconnectWithSessionStore(mockStore, kit, "testnet", backend);
    expect(result).toBeNull();
  });
});
