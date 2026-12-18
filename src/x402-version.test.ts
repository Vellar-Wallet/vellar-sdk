import packageJson from "../package.json";
import { describe, expect, it } from "vitest";
import { X402NotConfiguredError } from "./x402-types";
import {
  X402_MINIMUM_SDK_VERSION,
  assertX402Available,
  currentSdkVersion,
  isX402Available,
} from "./x402-version";

describe("x402 version floor detection", () => {
  it("the floor is the documented 0.4.0 minimum", () => {
    expect(X402_MINIMUM_SDK_VERSION).toBe("0.4.0");
  });

  it("detects the current package.json version as x402-capable", () => {
    expect(currentSdkVersion()).toBe(packageJson.version);
    expect(isX402Available(currentSdkVersion())).toBe(true);
    expect(() => assertX402Available(currentSdkVersion())).not.toThrow();
  });

  it("accepts the floor itself and rejects versions below it", () => {
    expect(isX402Available("0.4.0")).toBe(true);
    expect(isX402Available("0.3.9")).toBe(false);
    expect(isX402Available("0.3.0")).toBe(false);
    expect(isX402Available("0.0.1")).toBe(false);
    expect(isX402Available("")).toBe(false);
  });

  it("compares numerically per part, not lexicographically", () => {
    expect(isX402Available("0.4")).toBe(true);
    expect(isX402Available("0.4.1")).toBe(true);
    expect(isX402Available("0.10.0")).toBe(true);
    expect(isX402Available("1.0.0")).toBe(true);
    expect(isX402Available("0.3")).toBe(false);
    expect(isX402Available("0.3.10")).toBe(false);
  });

  it("assertX402Available throws the typed error naming the floor and the version found", () => {
    try {
      assertX402Available("0.3.9");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(X402NotConfiguredError);
      expect((err as Error).message).toContain("0.4.0");
      expect((err as Error).message).toContain("0.3.9");
    }
  });
});
