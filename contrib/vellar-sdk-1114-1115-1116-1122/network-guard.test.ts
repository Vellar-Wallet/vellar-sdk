import { describe, expect, it } from "vitest";
import { assertTestnetNetwork, NotTestnetError } from "./network-guard.js";

describe("assertTestnetNetwork (#1116)", () => {
  it("passes silently for testnet", () => {
    expect(() => assertTestnetNetwork("testnet")).not.toThrow();
  });

  it("refuses with NotTestnetError when configured for mainnet", () => {
    expect(() => assertTestnetNetwork("mainnet")).toThrow(NotTestnetError);
  });

  it("refuses for any other unexpected network string", () => {
    expect(() => assertTestnetNetwork("futurenet")).toThrow(NotTestnetError);
    expect(() => assertTestnetNetwork("")).toThrow(NotTestnetError);
  });

  it("names the offending network in the error message", () => {
    expect(() => assertTestnetNetwork("mainnet")).toThrow(/mainnet/);
  });

  it("proves the guard itself works: simulated integration-test entry refuses on mainnet", () => {
    // Mirrors how demo-seller-e2e.integration.test.ts calls this guard before
    // doing anything else — this is the "add a test proving this guard itself
    // works" requirement from #1116, run directly (not via the skipped
    // integration suite) so it always executes in CI.
    const runIntegrationLogic = (network: string) => {
      assertTestnetNetwork(network);
      throw new Error("should never reach past the guard in this test");
    };

    expect(() => runIntegrationLogic("mainnet")).toThrow(NotTestnetError);
  });
});
