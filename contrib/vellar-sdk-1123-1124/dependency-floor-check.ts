// Checks that packages/cli and packages/mcp-x402-payer each declare a
// `vellar-sdk` dependency range whose floor is at or above the documented
// x402 minimum (website/content/docs/x402.md: "requires vellar-sdk >= 0.4.0")
// (#1123). Part of the broader workspace version-consistency effort referenced
// in the issue (see also #1120/#1122 in this same 22-issue batch, which audit
// the SAME 0.4.0 claim from the CHANGELOG/capability angle).

import { readFileSync } from "node:fs";
import { rangeSatisfiesMinimum, UnsupportedRangeError } from "./semver-floor.js";

export const DOCUMENTED_MINIMUM_VERSION = "0.4.0";

export const WORKSPACE_PACKAGES_TO_CHECK = [
  "packages/cli/package.json",
  "packages/mcp-x402-payer/package.json",
] as const;

export interface PackageFloorCheck {
  packagePath: string;
  declaredRange: string | undefined;
  ok: boolean;
  reason?: string;
}

/**
 * Checks a single package's declared `vellar-sdk` range against the minimum.
 * `dependencies` is the package.json's merged `dependencies` map (pure — no
 * filesystem access), so tests can exercise every outcome without real files.
 */
export function checkDependencyFloor(
  packagePath: string,
  dependencies: Record<string, string>,
  minimumVersion: string = DOCUMENTED_MINIMUM_VERSION,
): PackageFloorCheck {
  const declaredRange = dependencies["vellar-sdk"];

  if (declaredRange === undefined) {
    return {
      packagePath,
      declaredRange: undefined,
      ok: false,
      reason: "no vellar-sdk dependency declared",
    };
  }

  try {
    const ok = rangeSatisfiesMinimum(declaredRange, minimumVersion);
    return {
      packagePath,
      declaredRange,
      ok,
      reason: ok
        ? undefined
        : `range "${declaredRange}" permits a version below ${minimumVersion}`,
    };
  } catch (err) {
    if (err instanceof UnsupportedRangeError) {
      return {
        packagePath,
        declaredRange,
        ok: false,
        reason: `cannot determine floor of range "${declaredRange}": ${err.message}`,
      };
    }
    throw err;
  }
}

/** Reads and checks the real package.json files in this workspace. */
export function checkWorkspacePackages(
  repoRoot: string,
  packagePaths: readonly string[] = WORKSPACE_PACKAGES_TO_CHECK,
): PackageFloorCheck[] {
  return packagePaths.map((relativePath) => {
    const fullPath = `${repoRoot}/${relativePath}`;
    const pkg = JSON.parse(readFileSync(fullPath, "utf8")) as {
      dependencies?: Record<string, string>;
    };
    return checkDependencyFloor(relativePath, pkg.dependencies ?? {});
  });
}
