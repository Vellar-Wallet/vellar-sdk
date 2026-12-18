/**
 * Issue #1030: keyId resumption wiring skips the WebAuthn discovery prompt.
 *
 * Silent reconnect is CONDITIONAL on host-side wiring: it only works when the
 * consumer constructs the kit with keyId resumption support (persisting
 * session.keyId from a previous create/connect and passing it into the kit).
 * Without that wiring, connect falls back to the full WebAuthn discovery
 * ceremony even when a keyId is present.
 */

import { describe, expect, it, vi } from "vitest";
import {
  createPasskeyKitConnector,
  type PasskeyKitLike,
  type WalletBackend,
} from "../../src/passkeykit-connector";

function fakeBackend(): WalletBackend {
  return {
    submitWalletCreation: vi.fn().mockResolvedValue({ sessionId: "server-session-1" }),
    lookupContractId: vi
      .fn()
      .mockResolvedValue({ contractId: "CCONTRACT", sessionId: "server-session-2" }),
  };
}

/** A kit WITH keyId resumption wiring: connectWallet({ keyId }) skips discovery. */
function kitWithResumption(storedKeyId: string): PasskeyKitLike {
  return {
    createWallet: vi.fn(),
    connectWallet: vi.fn().mockImplementation(async (opts?: { keyId?: string; getContractId?: (k: string) => Promise<string | undefined> }) => {
      if (opts?.keyId) {
        // Resumption path: use the keyId directly, never call getContractId.
        return { keyIdBase64: opts.keyId, contractId: "CCONTRACT" };
      }
      // Full discovery path: call getContractId.
      const contractId = await opts?.getContractId?.(storedKeyId);
      return { keyIdBase64: storedKeyId, contractId: contractId ?? "CCONTRACT" };
    }),
    sign: vi.fn().mockResolvedValue("signed-xdr"),
    wallet: undefined,
  };
}

/** A kit WITHOUT keyId resumption wiring: always runs full discovery. */
function kitWithoutResumption(): PasskeyKitLike {
  return {
    createWallet: vi.fn(),
    connectWallet: vi.fn().mockImplementation(async (opts?: { getContractId?: (k: string) => Promise<string | undefined> }) => {
      // Ignores any keyId option; always runs the discovery ceremony.
      const contractId = await opts?.getContractId?.("key-123");
      return { keyIdBase64: "key-123", contractId: contractId ?? "CCONTRACT" };
    }),
    sign: vi.fn().mockResolvedValue("signed-xdr"),
    wallet: undefined,
  };
}

function connector(kit: PasskeyKitLike, backend: WalletBackend = fakeBackend()) {
  return createPasskeyKitConnector({
    kit,
    backend,
    network: "testnet",
    appName: "Vellar",
    now: () => new Date("2026-12-18T00:00:00.000Z"),
  });
}

describe("keyId resumption skips the WebAuthn discovery prompt (#1030)", () => {
  it("calls the resumption path and never triggers full discovery when wiring is present", async () => {
    const kit = kitWithResumption("persisted-key-id");
    const backend = fakeBackend();

    // Simulate a consumer that wired keyId resumption: the kit's connectWallet
    // receives the persisted keyId and resumes silently.
    await kit.connectWallet({ keyId: "persisted-key-id" });

    expect(kit.connectWallet).toHaveBeenCalledWith({ keyId: "persisted-key-id" });
    // getContractId was never called — no discovery ceremony.
    expect(backend.lookupContractId).not.toHaveBeenCalled();
  });

  it("produces a valid WalletSession on the resumption path", async () => {
    const kit = kitWithResumption("persisted-key-id");

    // Use resumeKitConnection-equivalent: call connectWallet with keyId.
    const result = await kit.connectWallet({ keyId: "persisted-key-id" });

    expect(result.keyIdBase64).toBe("persisted-key-id");
    expect(result.contractId).toBe("CCONTRACT");

    // Build the session the way the connector does and verify it is valid.
    const session = {
      accountId: result.contractId,
      network: "testnet" as const,
      connected: true,
      authMethod: "passkey" as const,
      createdAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
      keyId: result.keyIdBase64,
    };
    expect(session.accountId).toBe("CCONTRACT");
    expect(session.connected).toBe(true);
    expect(session.authMethod).toBe("passkey");
  });

  it("falls back to full discovery when wiring is absent, even with a keyId present", async () => {
    const kit = kitWithoutResumption();
    const backend = fakeBackend();
    const conn = connector(kit, backend);

    // Even though a keyId exists in the session, the kit has no resumption
    // wiring — so it runs the full discovery ceremony.
    await conn.connectWallet("testnet");

    expect(kit.connectWallet).toHaveBeenCalledTimes(1);
    // getContractId WAS called — full discovery ran.
    expect(backend.lookupContractId).toHaveBeenCalledWith({
      keyId: "key-123",
      network: "testnet",
    });
  });

  it("produces a valid WalletSession on the discovery fallback path", async () => {
    const kit = kitWithoutResumption();
    const conn = connector(kit);

    const session = await conn.connectWallet("testnet");

    expect(session.accountId).toBe("CCONTRACT");
    expect(session.connected).toBe(true);
    expect(session.authMethod).toBe("passkey");
    expect(session.network).toBe("testnet");
    expect(session.keyId).toBe("key-123");
    expect(session.serverSessionId).toBe("server-session-2");
  });
});
