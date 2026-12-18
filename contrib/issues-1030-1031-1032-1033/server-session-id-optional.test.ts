/**
 * Issue #1032: WalletSession.serverSessionId is never required for a basic
 * create or connect call to succeed.
 *
 * serverSessionId is a fully optional, host-defined field — distinct from
 * required fields like accountId. A backend that never returns it must not
 * break create, connect, or a subsequent pay call.
 */

import { describe, expect, it, vi } from "vitest";
import {
  createPasskeyKitConnector,
  type PasskeyKitLike,
  type WalletBackend,
} from "../../src/passkeykit-connector";
import type { WalletSession } from "../../src/types";

const FIXED_NOW = new Date("2026-12-18T00:00:00.000Z");

/** Backend that NEVER returns a serverSessionId field. */
function backendWithoutServerSessionId(): WalletBackend {
  return {
    submitWalletCreation: vi.fn().mockResolvedValue({}),
    lookupContractId: vi.fn().mockResolvedValue({ contractId: "CCONTRACT" }),
  };
}

function fakeKit(): PasskeyKitLike {
  return {
    createWallet: vi.fn().mockResolvedValue({
      keyIdBase64: "key-123",
      contractId: "CCONTRACT",
      signedTx: "deploy-xdr",
    }),
    connectWallet: vi.fn().mockImplementation(async (opts?: { getContractId?: (k: string) => Promise<string | undefined> }) => {
      const contractId = await opts?.getContractId?.("key-123");
      return { keyIdBase64: "key-123", contractId: contractId ?? "CCONTRACT" };
    }),
    sign: vi.fn().mockResolvedValue("signed-xdr"),
    wallet: undefined,
  };
}

function connector(kit: PasskeyKitLike, backend: WalletBackend) {
  return createPasskeyKitConnector({
    kit,
    backend,
    network: "testnet",
    appName: "Vellar",
    now: () => FIXED_NOW,
  });
}

/** Minimal pay-path check: session is usable when serverSessionId is absent. */
function assertSessionUsableForPay(session: WalletSession): void {
  expect(session.accountId).toBeTruthy();
  expect(session.connected).toBe(true);
  expect(session.authMethod).toBe("passkey");
  expect(session.network).toBe("testnet");
  // serverSessionId is optional — its absence must not invalidate the session.
  expect(session.serverSessionId).toBeUndefined();
}

describe("serverSessionId is never required (#1032)", () => {
  it("create succeeds and returns a valid session without serverSessionId", async () => {
    const kit = fakeKit();
    const backend = backendWithoutServerSessionId();
    const session = await connector(kit, backend).createWallet({
      username: "alice",
      network: "testnet",
    });

    assertSessionUsableForPay(session);
    expect(session.keyId).toBe("key-123");
    expect(session.accountId).toBe("CCONTRACT");
  });

  it("connect succeeds and returns a valid session without serverSessionId", async () => {
    const kit = fakeKit();
    const backend = backendWithoutServerSessionId();
    const session = await connector(kit, backend).connectWallet("testnet");

    assertSessionUsableForPay(session);
    expect(session.keyId).toBe("key-123");
  });

  it("session without serverSessionId is usable for a subsequent pay call", async () => {
    const kit = fakeKit();
    const backend = backendWithoutServerSessionId();
    const conn = connector(kit, backend);
    const session = await conn.createWallet({ network: "testnet" });

    // Sign with the session — the pay path uses signTransaction.
    const signed = await conn.signTransaction({ xdr: "tx-xdr", network: "testnet" });
    expect(signed.signedXdr).toBe("signed-xdr");
    // Session remains valid and connected.
    expect(session.connected).toBe(true);
    assertSessionUsableForPay(session);
  });

  it("create and connect both omit serverSessionId when backend does not supply it", async () => {
    const kit = fakeKit();
    const backend = backendWithoutServerSessionId();
    const conn = connector(kit, backend);

    const created = await conn.createWallet({ network: "testnet" });
    const connected = await conn.connectWallet("testnet");

    expect(created.serverSessionId).toBeUndefined();
    expect(connected.serverSessionId).toBeUndefined();
    // Both sessions are structurally identical apart from timestamps.
    expect(created.accountId).toBe(connected.accountId);
    expect(created.authMethod).toBe("passkey");
    expect(connected.authMethod).toBe("passkey");
  });
});
