// Issue #1020: createRpcBalanceReader must reject a malformed `rpcUrl` at
// construction with a clear, named error, and accept a well-formed one.
//
// Uses the real @stellar/stellar-sdk (no mocks): construction never touches the
// network, so these tests stay hermetic AND prove the named error replaces the
// SDK's own raw errors rather than a mock's.

import { describe, expect, it } from "vitest";
import {
  InvalidRpcUrlError,
  assertValidRpcUrl,
  createValidatedRpcBalanceReader,
  type InvalidRpcUrlReason,
} from "./rpc-url-validation";

const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";

function construct(rpcUrl: unknown) {
  return createValidatedRpcBalanceReader({ rpcUrl: rpcUrl as string, networkPassphrase: NETWORK_PASSPHRASE });
}

describe("createRpcBalanceReader rpcUrl validation (#1020)", () => {
  describe("malformed rpcUrl fails at construction with InvalidRpcUrlError", () => {
    const cases: Array<[string, unknown, InvalidRpcUrlReason]> = [
      ["unparseable text", "not a url", "unparseable"],
      ["a host with no scheme", "soroban-testnet.stellar.org", "unparseable"],
      ["a scheme with no host", "https://", "unparseable"],
      ["an empty string", "", "empty"],
      ["whitespace only", "   ", "empty"],
      ["undefined", undefined, "not-a-string"],
      ["null", null, "not-a-string"],
      ["a number", 8000, "not-a-string"],
      ["plain http", "http://rpc.example.com", "insecure-protocol"],
      ["a non-http scheme", "ftp://rpc.example.com", "unsupported-protocol"],
      ["host:port misread as a scheme", "localhost:8000", "unsupported-protocol"],
    ];

    for (const [label, value, reason] of cases) {
      it(`rejects ${label}`, () => {
        let thrown: unknown;
        try {
          construct(value);
        } catch (err) {
          thrown = err;
        }
        expect(thrown).toBeInstanceOf(InvalidRpcUrlError);
        const error = thrown as InvalidRpcUrlError;
        expect(error.name).toBe("InvalidRpcUrlError");
        expect(error.reason).toBe(reason);
        expect(error.message).toContain("createRpcBalanceReader");
        expect(error.message).toContain("rpcUrl");
        expect(error.message).toContain("https://soroban-testnet.stellar.org");
      });
    }

    it("is a plain Error, not the SDK's raw TypeError", () => {
      expect(() => construct("not a url")).toThrow(InvalidRpcUrlError);
      expect(() => construct("not a url")).not.toThrow(TypeError);
    });

    it("throws synchronously at construction, not on the first balance query", () => {
      // If validation were deferred, construct() would return a reader and the
      // failure would only appear when getTokenBalance runs.
      let reader: unknown;
      expect(() => {
        reader = construct("not a url");
      }).toThrow(InvalidRpcUrlError);
      expect(reader).toBeUndefined();
    });

    it("names the offending value in the message", () => {
      expect(() => construct("not a url")).toThrow(/"not a url"/);
      expect(() => construct(undefined)).toThrow(/got undefined/);
    });

    it("never echoes credentials embedded in the URL", () => {
      let message = "";
      try {
        construct("ftp://admin:hunter2@rpc.example.com");
      } catch (err) {
        message = (err as Error).message;
      }
      expect(message).toContain("***@");
      expect(message).not.toContain("hunter2");
      expect(message).not.toContain("admin");
    });

    it("truncates very long values", () => {
      const error = (() => {
        try {
          construct(`${"x".repeat(500)} not a url`);
        } catch (err) {
          return err as Error;
        }
        throw new Error("expected construction to throw");
      })();
      expect(error.message.length).toBeLessThan(400);
      expect(error.message).toContain("...");
    });
  });

  describe("well-formed rpcUrl constructs without error", () => {
    it("accepts the documented testnet endpoint", () => {
      const reader = construct("https://soroban-testnet.stellar.org");
      expect(typeof reader.getTokenBalance).toBe("function");
    });

    it("accepts https URLs with a port and path", () => {
      expect(() => construct("https://rpc.example.com:8443/soroban/rpc")).not.toThrow();
    });

    it("accepts an https URL carrying credentials", () => {
      expect(() => construct("https://user:pass@rpc.example.com")).not.toThrow();
    });

    it("does not make a network request at construction", () => {
      // `.invalid` is reserved (RFC 2606) and never resolves: construction must
      // succeed anyway because nothing is fetched until a balance is read.
      expect(() => construct("https://rpc.never-resolves.invalid")).not.toThrow();
    });
  });

  describe("assertValidRpcUrl", () => {
    it("narrows to string on success", () => {
      const value: unknown = "https://soroban-testnet.stellar.org";
      assertValidRpcUrl(value);
      const narrowed: string = value;
      expect(narrowed).toBe("https://soroban-testnet.stellar.org");
    });

    it("accepts mixed-case scheme, which URL normalises", () => {
      expect(() => assertValidRpcUrl("HTTPS://rpc.example.com")).not.toThrow();
    });
  });
});
