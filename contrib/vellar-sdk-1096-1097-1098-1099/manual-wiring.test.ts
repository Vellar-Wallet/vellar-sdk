import { describe, expect, it } from "vitest";
import { WalletNotReadyError } from "../../src/client";
import { InvalidRecipientError } from "../../src/payments-client";
import { PasskeyBrowserRequiredError, WalletNetworkMismatchError } from "../../src/passkeykit-connector";
import { createMemoryStorageAdapter } from "../../src/session";
import {
  RECIPIENT,
  USDC,
  WALLET_C_ADDRESS,
  createMockBackend,
  createMockKit,
  createMockSac,
  isValidStellarAddress,
  withMockWebAuthnContext,
} from "./fakes";
import { createManualWallet, runManualWiringExample } from "./manual-wiring";

function wallet(overrides: Partial<Parameters<typeof createManualWallet>[0]> = {}) {
  return createManualWallet({
    kit: createMockKit(),
    backend: createMockBackend(),
    sac: createMockSac(),
    network: "testnet",
    appName: "Test",
    isValidAddress: isValidStellarAddress,
    storage: createMemoryStorageAdapter(),
    ...overrides,
  });
}

describe("manual createPasskeyKitConnector wiring, end to end (#1099)", () => {
  it("creates, reconnects, prepares and confirms a payment with no passkey ceremony", async () => {
    const result = await runManualWiringExample();

    expect(result.created).toMatchObject({
      accountId: WALLET_C_ADDRESS,
      network: "testnet",
      connected: true,
      authMethod: "passkey",
      serverSessionId: "server-session-create",
    });
    expect(result.connected.serverSessionId).toBe("server-session-connect");
    expect(result.review).toEqual({
      from: WALLET_C_ADDRESS,
      to: RECIPIENT,
      token: USDC,
      amount: 25_000_000n,
      network: "testnet",
    });
    expect(result.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.kitCalls).toEqual(["kit.createWallet", "kit.connectWallet", "kit.sign"]);
    expect(result.submitted).toHaveLength(1);
    expect(result.submitted[0]!.network).toBe("testnet");
  });

  it("keeps the session store in step with create, connect and disconnect", async () => {
    const w = wallet();
    await withMockWebAuthnContext(async () => {
      expect(w.sessions.getState().status).toBe("loading");
      await w.create("bob");
      expect(w.sessions.getState().status).toBe("connected");
      await w.disconnect();
      expect(w.sessions.getState()).toMatchObject({ status: "disconnected", session: null });
      await w.connect();
      expect(w.sessions.getState().session?.accountId).toBe(WALLET_C_ADDRESS);
    });
  });

  it("does not sign or submit until confirm() is called", async () => {
    const kit = createMockKit();
    const backend = createMockBackend();
    const w = wallet({ kit, backend });
    await withMockWebAuthnContext(() => w.connect());
    await w.prepare({ to: RECIPIENT, token: USDC, amount: 1n });
    expect(kit.calls).not.toContain("kit.sign");
    expect(backend.submitted).toHaveLength(0);
  });
});

describe("manual wiring failure modes (#1099)", () => {
  it("refuses to prepare before create() or connect()", async () => {
    await expect(wallet().prepare({ to: RECIPIENT, token: USDC, amount: 1n })).rejects.toBeInstanceOf(
      WalletNotReadyError,
    );
  });

  it("surfaces the connector's browser guard when no WebAuthn context exists", async () => {
    const g = globalThis as { window?: unknown };
    expect(g.window).toBeUndefined();
    await expect(wallet().connect()).rejects.toBeInstanceOf(PasskeyBrowserRequiredError);
  });

  it("rejects an invalid recipient before anything is signed", async () => {
    const kit = createMockKit();
    await expect(runManualWiringExample({ kit, to: "not-an-address" })).rejects.toBeInstanceOf(
      InvalidRecipientError,
    );
    expect(kit.calls).not.toContain("kit.sign");
  });

  it("rejects a zero amount at prepare", async () => {
    await expect(runManualWiringExample({ amount: 0n })).rejects.toThrow(/greater than zero/);
  });

  it("propagates a dismissed passkey prompt from confirm() and submits nothing", async () => {
    const backend = createMockBackend();
    await expect(
      runManualWiringExample({ kit: createMockKit({ signError: new Error("user dismissed passkey") }), backend }),
    ).rejects.toThrow("user dismissed passkey");
    expect(backend.submitted).toHaveLength(0);
  });

  it("propagates a backend submission failure", async () => {
    await expect(
      runManualWiringExample({ backend: createMockBackend({ submitError: new Error("relayer unavailable") }) }),
    ).rejects.toThrow("relayer unavailable");
  });

  it("does not start a session when wallet creation fails", async () => {
    const w = wallet({ kit: createMockKit({ createError: new Error("registration cancelled") }) });
    await withMockWebAuthnContext(async () => {
      await expect(w.create()).rejects.toThrow("registration cancelled");
    });
    expect(w.sessions.getState().session).toBeNull();
  });

  it("keeps the connector pinned to its network", async () => {
    const w = wallet();
    await withMockWebAuthnContext(async () => {
      await expect(w.connector.connectWallet("mainnet")).rejects.toBeInstanceOf(WalletNetworkMismatchError);
    });
  });
});
