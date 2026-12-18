// x402 version floor at startup: vellar-sdk >= 0.4.0 is required before any
// x402 command runs. A permissive dependency range can resolve an older
// vellar-sdk whose exports predate wallet.x402, and without this check the
// mismatch surfaces as an obscure missing-export error mid-command instead of
// a clear message up front.
//
// This is a specific instance of the broader workspace version-drift concern
// tracked in the issue tracker (see #1124 for mismatched workspace versions and
// #624 for CLI dependency drift behind the root package version).
//
// The version logic is duplicated from vellar-sdk's own x402 version floor on
// purpose: the check must still work when the resolved vellar-sdk is TOO OLD to
// export anything, so it cannot depend on the package it is validating.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/** The documented minimum vellar-sdk for x402 features (x402.md). */
export const X402_MINIMUM_VELLAR_SDK_VERSION = "0.4.0";

/** The resolved vellar-sdk predates the x402 feature floor. */
export class X402SdkVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "X402SdkVersionError";
  }
}

/** Numeric major.minor.patch comparison; missing parts count as 0. */
function compareVersions(a: string, b: string): number {
  const left = a.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const right = b.split(".").map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function isX402SdkVersionOk(version: string): boolean {
  return compareVersions(version, X402_MINIMUM_VELLAR_SDK_VERSION) >= 0;
}

export function assertX402SdkVersion(version: string): void {
  if (!isX402SdkVersionOk(version)) {
    throw new X402SdkVersionError(
      `x402 features require vellar-sdk >= ${X402_MINIMUM_VELLAR_SDK_VERSION}, but the ` +
        `resolved vellar-sdk is ${version || "(unknown)"}. Upgrade vellar-sdk (and check ` +
        "for workspace version drift) before attempting x402 payments.",
    );
  }
}

/** Read the version of the vellar-sdk this package actually resolved. */
export function resolvedVellarSdkVersion(): string {
  const require = createRequire(import.meta.url);
  let dir = dirname(require.resolve("vellar-sdk"));
  for (;;) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
        name?: unknown;
        version?: unknown;
      };
      if (pkg.name === "vellar-sdk") {
        return typeof pkg.version === "string" ? pkg.version : "";
      }
    } catch {
      // Not this level; keep walking up from the resolved entry point.
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new X402SdkVersionError("could not read the resolved vellar-sdk's package.json version");
}

/** Startup check, run before any x402 command executes. */
export function checkX402VellarSdkVersion(
  resolveVersion: () => string = resolvedVellarSdkVersion,
): void {
  assertX402SdkVersion(resolveVersion());
}
