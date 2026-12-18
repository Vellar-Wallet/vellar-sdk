/**
 * Issue #1033: authMethod on WalletSession is always exactly the literal
 * "passkey" and never a different string value.
 *
 * authMethod is currently a literal "passkey" type. It may be extended with
 * additional values in the future as a forward-compatible discriminator.
 * Consumers branching on this field today can rely on it being "passkey".
 */

import { describe, expect, it, expectTypeOf, vi } from "vitest";
import {
  createPasskeyKitConnector,
  type PasskeyKitLike,
  type WalletBackend,
} from "../../src/passkeykit-connector";
import type { WalletSession } from "../../src/types";

const FIXED_NOW = new Date("2026-12-18T00:00:00.000Z");

function fakeKit(): PasskeyKitLike {
  return {
    createWallet: vi.fn().mockResolvedValue({
      keyIdBase64: "key-123",
      contractId: "CCONTRACT",
      signedTx: "deploy-xdr",
    }),
    connectWallet: vi.fn().mockResolvedValue({ keyIdBase64: "key-123", contractId: "CCONTRACT" }),
    sign: vi.fn().mockResolvedValue("signed-xdr"),
    wallet: undefined,
  };
}

function fakeBackend(): WalletBackend {
  return {
    submitWalletCreation: vi.fn().mockResolvedValue({ sessionId: "server-session-1" }),
    lookupContractId: vi
      .fn()
      .mockResolvedValue({ contractId: "CCONTRACT", sessionId: "server-session-2" }),
  };
}

function connector(kit: PasskeyKitLike = fakeKit(), backend: WalletBackend = fakeBackend()) {
  return createPasskeyKitConnector({
    kit,
    backend,
    network: "testnet",
    appName: "Vellar",
    now: () => FIXED_NOW,
  });
}

describe("authMethod is always the literal 'passkey' (#1033)", () => {
  it("create produces authMethod === 'passkey'", async () => {
    const session = await connector().createWallet({ network: "testnet" });
    expect(session.authMethod).toBe("passkey");
  });

  it("connect produces authMethod === 'passkey'", async () => {
    const session = await connector().connectWallet("testnet");
    expect(session.authMethod).toBe("passkey");
  });

  it("every session from create or connect has authMethod 'passkey'", async () => {
    const conn = connector();
    const sessions = [
      await conn.createWallet({ network: "testnet" }),
      await conn.connectWallet("testnet"),
    ];
    for (const session of sessions) {
      expect(session.authMethod).toBe("passkey");
      // Never a different string value.
      expect(typeof session.authMethod).toBe("string");
      expect(session.authMethod).not.toBe("password");
      expect(session.authMethod).not.toBe("oauth");
      expect(session.authMethod).not.toBe("");
    }
  });

  it("type of authMethod is the literal 'passkey', not a wider string type", () => {
    // Type-level assertion: authMethod must be the literal type "passkey".
    expectTypeOf<WalletSession["authMethod"]>().toEqualTypeOf<"passkey">();
  });

  it("sessionFor always stamps authMethod 'passkey' regardless of input", async () => {
    const kit = fakeKit();
    const conn = connector(kit);
    const session = await conn.createWallet({ network: "testnet" });
    // The only possible value is "passkey" — the type forbids anything else.
    expect(session.authMethod).toBe("passkey");
  });
});
