import { describe, expect, it } from "vitest";
import {
  X402_MINIMUM_VELLAR_SDK_VERSION,
  X402SdkVersionError,
  assertX402SdkVersion,
  checkX402VellarSdkVersion,
  isX402SdkVersionOk,
} from "../src/version-guard.js";

describe("vellar-sdk x402 version guard", () => {
  it("the floor is the documented 0.4.0 x402 minimum", () => {
    expect(X402_MINIMUM_VELLAR_SDK_VERSION).toBe("0.4.0");
  });

  it("simulated resolved vellar-sdk below 0.4.0 refuses at startup with a clear error", () => {
    for (const version of ["0.3.9", "0.3.0", "0.0.1", ""]) {
      expect(() => checkX402VellarSdkVersion(() => version)).toThrow(X402SdkVersionError);
    }
    try {
      checkX402VellarSdkVersion(() => "0.3.9");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(X402SdkVersionError);
      expect((err as Error).message).toContain("0.4.0");
      expect((err as Error).message).toContain("0.3.9");
      expect((err as Error).message).toMatch(/upgrade vellar-sdk/i);
    }
  });

  it("the floor itself and later versions pass the startup check", () => {
    expect(() => checkX402VellarSdkVersion(() => "0.4.0")).not.toThrow();
    expect(() => checkX402VellarSdkVersion(() => "0.6.2")).not.toThrow();
    expect(() => assertX402SdkVersion("1.0.0")).not.toThrow();
  });

  it("compares versions numerically per part", () => {
    expect(isX402SdkVersionOk("0.4")).toBe(true);
    expect(isX402SdkVersionOk("0.10.0")).toBe(true);
    expect(isX402SdkVersionOk("0.3.10")).toBe(false);
  });
});
