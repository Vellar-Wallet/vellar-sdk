import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import {
  checkDependencyFloor,
  checkWorkspacePackages,
  DOCUMENTED_MINIMUM_VERSION,
  WORKSPACE_PACKAGES_TO_CHECK,
} from "./dependency-floor-check.js";

describe("checkDependencyFloor (#1123)", () => {
  it("passes when the declared range's floor is above the minimum", () => {
    const result = checkDependencyFloor("packages/cli/package.json", {
      "vellar-sdk": "^0.6.2",
    });
    expect(result.ok).toBe(true);
    expect(result.reason).toBeUndefined();
  });

  it("fails when the declared range would permit a version below 0.4.0", () => {
    const result = checkDependencyFloor("packages/cli/package.json", {
      "vellar-sdk": "^0.3.0",
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("below");
  });

  it("fails with a clear reason when vellar-sdk is not declared at all", () => {
    const result = checkDependencyFloor("packages/cli/package.json", {});
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("no vellar-sdk dependency declared");
  });

  it("fails (not throws) on a range this checker cannot parse, with the reason explaining why", () => {
    const result = checkDependencyFloor("packages/cli/package.json", {
      "vellar-sdk": "^0.6.2 || ^1.0.0",
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("cannot determine floor");
  });
});

describe("checkWorkspacePackages — confirms, against this repo's REAL package.json files (#1123)", () => {
  it("both packages/cli and packages/mcp-x402-payer currently satisfy the documented 0.4.0 minimum", () => {
    const repoRoot = resolve(import.meta.dirname, "../..");
    const results = checkWorkspacePackages(repoRoot);

    expect(results).toHaveLength(WORKSPACE_PACKAGES_TO_CHECK.length);
    for (const result of results) {
      expect(result.ok, `${result.packagePath}: ${result.reason}`).toBe(true);
      expect(result.declaredRange).toBeDefined();
    }
  });

  it("the documented minimum this check verifies against is 0.4.0", () => {
    expect(DOCUMENTED_MINIMUM_VERSION).toBe("0.4.0");
  });
});
