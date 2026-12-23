import { describe, expect, it } from "vitest";
import { createX402Facade } from "../../src/x402-facade.js";
import {
  auditX402MinimumVersionClaim,
  DOCUMENTED_MINIMUM_VERSION,
} from "./x402-min-version-audit.js";

describe("auditX402MinimumVersionClaim (#1120)", () => {
  it("honestly reports the historical 0.4.0 baseline is not verifiable in this repo", () => {
    const facade = createX402Facade({ resolveSigner: () => ({}) as never });
    const result = auditX402MinimumVersionClaim(facade);

    expect(result.historicalBaselineVerifiable).toBe(false);
    expect(result.limitation).toContain(DOCUMENTED_MINIMUM_VERSION);
  });

  it("confirms the real wallet.x402.createPayment facade exposes fetch and createPayment", () => {
    const facade = createX402Facade({ resolveSigner: () => ({}) as never });
    const result = auditX402MinimumVersionClaim(facade);

    expect(result.currentCapabilitiesPresent).toBe(true);
    expect(result.missingCapabilities).toEqual([]);
  });

  it("flags a missing capability by name when the facade is incomplete", () => {
    const result = auditX402MinimumVersionClaim({ fetch: () => {} });

    expect(result.currentCapabilitiesPresent).toBe(false);
    expect(result.missingCapabilities).toEqual(["createPayment"]);
  });

  it("flags both capabilities missing on an empty object", () => {
    const result = auditX402MinimumVersionClaim({});

    expect(result.missingCapabilities).toEqual(["fetch", "createPayment"]);
  });
});
