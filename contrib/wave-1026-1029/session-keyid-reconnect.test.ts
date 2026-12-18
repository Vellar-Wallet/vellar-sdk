// End-to-end persisted-keyId reconnect (issue #1029).
//
// wallet-methods.md documents `keyId` as the passkey credential id to persist
// for silent reconnect. This suite combines `createSessionStore` persistence
// with an actual connect on a fresh instance — not persistence and reconnect
// as two unrelated concerns — and asserts the reconnect uses the persisted
// keyId and skips the WebAuthn discovery ceremony.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createVellarWallet } from "../src/client";
import { createMemoryStorageAdapter, createSessionStore } from "../src/session";
import type { WalletSession } from "../src/types";
import { resumeKitConnection } from "../src/passkeykit-connector";
import type { TokenInfo } from "../src/balances";

beforeEach(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("navigator", { credentials: {} });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const KEY_ID = "key-base64url-credential";
const CONTRACT = "CWALLET123";
const token: TokenInfo = { contractId: "CTOKEN", symbol: "XLM", decimals: 7 };

function firstConnectSession(): WalletSession {
  return {
    accountId: CONTRACT,
    network: "testnet",
    connected: true,
    authMethod: "passkey",
    createdAt: "2026-07-16T10:00:00.000Z",
    lastActiveAt: "2026-07-16T10:00:00.000Z",
    keyId: KEY_ID,
    serverSessionId: "sess-1",
  };
}

function fakeKit() {
  return {
    createWallet: vi.fn(async () => ({
      keyIdBase64: KEY_ID,
      contractId: CONTRACT,
      signedTx: "signed-deploy-xdr",
    })),
    // Distinguishes silent reconnect (opts.keyId) from a discovery ceremony
    // (opts.getContractId present, no keyId).
    connectWallet: vi.fn(async (opts?: { keyId?: string; getContractId?: unknown }) => ({
      keyIdBase64: KEY_ID,
      contractId: CONTRACT,
      ...(opts?.getContractId ? { usedLookup: true } : {}),
    })),
    sign: vi.fn(async (tx: unknown) => tx),
    wallet: undefined as unknown,
  };
}

function fakeBackend() {
  return {
    submitWalletCreation: vi.fn(async () => ({ sessionId: "sess-1" })),
    lookupContractId: vi.fn(async () => ({ contractId: CONTRACT, sessionId: "sess-2" })),
    submitTransaction: vi.fn(async () => ({ hash: "txhash-abc" })),
  };
}

function fakeSac() {
  return {
    getSACClient: vi.fn(() => ({ transfer: vi.fn(async () => "built-transfer-xdr") })),
  };
}

function buildWallet(kit: ReturnType<typeof fakeKit>) {
  return createVellarWallet({
    network: "testnet",
    appName: "Test App",
    kit: kit as never,
    backend: fakeBackend() as never,
    sac: fakeSac() as never,
    isValidAddress: () => true,
  });
}

describe("WalletSession.keyId round-trips through createSessionStore and silent reconnect (#1029)", () => {
  it("persists keyId through createSessionStore and restores it on a fresh store", async () => {
    const storage = createMemoryStorageAdapter();
    const store = createSessionStore(storage);
    await store.getState().start(firstConnectSession());

    // Fresh store against the same adapter — as after a page reload.
    const freshStore = createSessionStore(storage);
    await freshStore.getState().restore();

    expect(freshStore.getState().status).toBe("connected");
    expect(freshStore.getState().session?.keyId).toBe(KEY_ID);
  });

  it("connect on a fresh instance uses the persisted keyId and skips discovery", async () => {
    const storage = createMemoryStorageAdapter();
    await createSessionStore(storage).getState().start(firstConnectSession());

    const freshStore = createSessionStore(storage);
    await freshStore.getState().restore();
    const restored = freshStore.getState().session;
    expect(restored?.keyId).toBe(KEY_ID);

    // Fresh page → fresh kit. The host wires keyId resumption (wallet-methods.md
    // `connect()`), then the wallet facade connects as usual.
    const kit = fakeKit();
    await resumeKitConnection(kit, restored!.keyId!);
    expect(kit.connectWallet).toHaveBeenCalledWith({ keyId: KEY_ID });

    const silentOpts = kit.connectWallet.mock.calls[0]?.[0] as
      | { keyId?: string; getContractId?: unknown }
      | undefined;
    expect(silentOpts?.keyId).toBe(KEY_ID);
    // No discovery ceremony: no getContractId lookup hook was passed.
    expect(silentOpts?.getContractId).toBeUndefined();

    kit.connectWallet.mockClear();
    kit.wallet = { id: CONTRACT };
    const wallet = buildWallet(kit);
    const session = await wallet.connect();

    expect(session.keyId).toBe(KEY_ID);
    expect(session.accountId).toBe(CONTRACT);
    expect(wallet.session?.keyId).toBe(KEY_ID);
  });

  it("a discovery reconnect (no persisted keyId) still passes getContractId", async () => {
    const kit = fakeKit();
    const wallet = buildWallet(kit);
    await wallet.connect();

    const opts = kit.connectWallet.mock.calls[0]?.[0] as
      | { keyId?: string; getContractId?: unknown }
      | undefined;
    // The default connect path is a discovery ceremony — distinct from the
    // silent keyId path above.
    expect(opts?.keyId).toBeUndefined();
    expect(opts?.getContractId).toBeTypeOf("function");
  });

  it("keyId survives a pay() on the restored wallet", async () => {
    const storage = createMemoryStorageAdapter();
    await createSessionStore(storage).getState().start(firstConnectSession());
    const freshStore = createSessionStore(storage);
    await freshStore.getState().restore();

    const kit = fakeKit();
    await resumeKitConnection(kit, freshStore.getState().session!.keyId!);
    kit.wallet = { id: CONTRACT };
    const wallet = buildWallet(kit);
    await wallet.connect();

    const result = await wallet.pay({ to: "CDEST", amount: 5n, token });
    expect(result.hash).toBe("txhash-abc");
    expect(wallet.session?.keyId).toBe(KEY_ID);
  });
});
