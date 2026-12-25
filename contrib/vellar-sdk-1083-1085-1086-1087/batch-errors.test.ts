import { Address, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "../structured-error-codes";
import {
  AuthEntryExpiredError,
  BATCH_ERRORS,
  UnsupportedCredentialTypeError,
  VellarTypedError,
  assertAuthEntryNotExpired,
  assertV1AddressCredential,
  codeOf,
} from "./batch-errors";

const WALLET = "CAFIATCEAZJTGQQKFL3N2YB6VMCUN2UYX4QD5A3FALDRU7UJJ6OWBKOW";
const TOKEN = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

function authEntry(credentials: xdr.SorobanCredentials): xdr.SorobanAuthorizationEntry {
  return new xdr.SorobanAuthorizationEntry({
    credentials,
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(TOKEN).toScAddress(),
          functionName: "transfer",
          args: [],
        }),
      ),
      subInvocations: [],
    }),
  });
}

const v1 = () =>
  authEntry(
    xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(WALLET).toScAddress(),
        nonce: xdr.Int64.fromString("1"),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
  );

describe("shared base type conformance for the batch errors", () => {
  it("every batch error builds, keeps its name, and has a SCREAMING_SNAKE_CASE code", () => {
    for (const e of BATCH_ERRORS) {
      const err = e.make();
      expect(err).toBeInstanceOf(Error);
      expect(err.name).toBe(e.name);
      expect(codeOf(err)?.code).toBe(e.code);
      expect(e.code).toMatch(/^[A-Z][A-Z0-9_]+$/);
    }
  });

  it("every class declared in this batch extends the base type with its own code", () => {
    for (const e of BATCH_ERRORS.filter((x) => x.declaredIn.startsWith("contrib/"))) {
      const err = e.make();
      expect(err).toBeInstanceOf(VellarTypedError);
      expect(codeOf(err)?.source).toBe("instance");
    }
  });

  it("codes are unique", () => {
    const codes = BATCH_ERRORS.map((e) => e.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("reuses the existing structured-error-codes values instead of minting new ones", () => {
    expect(BATCH_ERRORS.find((e) => e.name === "X402NotConfiguredError")?.code).toBe(ERROR_CODES.X402NotConfiguredError);
    expect(BATCH_ERRORS.find((e) => e.name === "MaxAmountExceededError")?.code).toBe(ERROR_CODES.MaxAmountExceededError);
  });

  it("no new code collides with one already in structured-error-codes", () => {
    const existing = new Set<string>(Object.values(ERROR_CODES));
    for (const e of BATCH_ERRORS.filter((x) => !(x.name in ERROR_CODES))) expect(existing.has(e.code)).toBe(false);
  });
});

describe("codeOf", () => {
  it("prefers the instance field over the registry", () => {
    const err = Object.assign(new Error("x"), { name: "X402NotConfiguredError", code: "OWN" });
    expect(codeOf(err)).toEqual({ code: "OWN", source: "instance" });
  });

  it("ignores an empty or non-string code field", () => {
    const err = Object.assign(new Error("x"), { name: "X402NotConfiguredError", code: 7 });
    expect(codeOf(err)).toEqual({ code: "X402_NOT_CONFIGURED", source: "registry" });
    expect(codeOf(Object.assign(new Error("x"), { code: "" }))).toBeUndefined();
  });

  it("returns undefined for an unknown error and for non-errors", () => {
    expect(codeOf(new TypeError("x"))).toBeUndefined();
    expect(codeOf({ name: "X402NotConfiguredError" })).toBeUndefined();
    expect(codeOf("X402NotConfiguredError")).toBeUndefined();
  });
});

describe("assertAuthEntryNotExpired", () => {
  it("accepts an entry through its expiration ledger", () => {
    expect(() => assertAuthEntryNotExpired(100, 99)).not.toThrow();
    expect(() => assertAuthEntryNotExpired(100, 100)).not.toThrow();
  });

  it("throws AuthEntryExpiredError once the ledger has passed, with both ledgers", () => {
    try {
      assertAuthEntryNotExpired(100, 101);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(AuthEntryExpiredError);
      expect(err).toMatchObject({ expirationLedger: 100, currentLedger: 101, code: "X402_AUTH_ENTRY_EXPIRED" });
      expect((err as Error).message).toMatch(/Sign a fresh payload/);
    }
  });
});

describe("assertV1AddressCredential", () => {
  it("accepts a V1 address credential", () => {
    expect(() => assertV1AddressCredential(v1())).not.toThrow();
  });

  it("rejects a source-account credential with UnsupportedCredentialTypeError", () => {
    const entry = authEntry(xdr.SorobanCredentials.sorobanCredentialsSourceAccount());
    try {
      assertV1AddressCredential(entry);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(UnsupportedCredentialTypeError);
      expect(err).toMatchObject({
        credentialType: "sorobanCredentialsSourceAccount",
        code: "X402_UNSUPPORTED_CREDENTIAL_TYPE",
      });
    }
  });

  it("keeps the signer's existing message, so the swap from a plain Error is drop-in", () => {
    const entry = authEntry(xdr.SorobanCredentials.sorobanCredentialsSourceAccount());
    expect(() => assertV1AddressCredential(entry)).toThrow(
      "x402 signer expects V1 sorobanCredentialsAddress, got sorobanCredentialsSourceAccount",
    );
  });
});
