import { describe, expect, it } from "vitest";
import { configFromBudget } from "./budget-to-max-amount-config";

describe("configFromBudget (#1109)", () => {
  it("converts a 7-decimal human-readable budget to the correct base units", () => {
    const config = configFromBudget("0.1", {
      contractId: "CUSDC",
      decimals: 7,
    });

    expect(config.maxAmount).toBe(1_000_000n);
  });

  it("converts a differently-decimaled (2-decimal) human-readable budget correctly", () => {
    const config = configFromBudget("5", { contractId: "CGOLD", decimals: 2 });

    expect(config.maxAmount).toBe(500n);
  });

  it("includes allowedAssets in the config when given", () => {
    const config = configFromBudget("1", { contractId: "CUSDC", decimals: 7 }, ["CUSDC"]);

    expect(config.allowedAssets).toEqual(["CUSDC"]);
  });

  it("omits allowedAssets entirely when not given, rather than setting it to undefined", () => {
    const config = configFromBudget("1", { contractId: "CUSDC", decimals: 7 });

    expect("allowedAssets" in config).toBe(false);
  });

  it("truncates over-precise input consistently with the helper's documented rounding", () => {
    const config = configFromBudget("1.00000005", { contractId: "CUSDC", decimals: 7 });

    expect(config.maxAmount).toBe(10_000_000n);
  });
});
