// x402 version floor — x402 features (wallet.x402 and its signers) shipped in
// vellar-sdk 0.4.0. A consumer resolving an older installed version would
// otherwise discover the gap only as an obscure missing-export error at import
// time. This module turns that into an explicit, testable answer: does the
// installed vellar-sdk carry the x402 feature set?

import packageJson from "../package.json";
import { X402NotConfiguredError } from "./x402-types";

/**
 * The first vellar-sdk release whose x402 feature set is supported — the
 * `vellar-sdk >= 0.4.0` floor documented in website/content/docs/x402.md.
 */
export const X402_MINIMUM_SDK_VERSION = "0.4.0";

/** The version of the running vellar-sdk build (its own package.json version). */
export function currentSdkVersion(): string {
  return packageJson.version;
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

/**
 * Detection mechanism for the x402 version floor: compares a version string —
 * by default the running build's own `package.json` version ({@link
 * currentSdkVersion}) — against {@link X402_MINIMUM_SDK_VERSION} (0.4.0, the
 * documented minimum for x402 features). `true` means the x402 feature set is
 * expected to be present; `false` means an import of the x402 exports would
 * fail with a missing-export error on that version.
 */
export function isX402Available(version: string = currentSdkVersion()): boolean {
  return compareVersions(version, X402_MINIMUM_SDK_VERSION) >= 0;
}

/**
 * Throw unless `version` (default: the running build's own package.json
 * version) meets the documented x402 minimum of vellar-sdk 0.4.0. Call before
 * using x402 features when the resolved version cannot be trusted to be
 * current; the error names both the floor and the version found.
 */
export function assertX402Available(version: string = currentSdkVersion()): void {
  if (!isX402Available(version)) {
    throw new X402NotConfiguredError(
      `wallet.x402 requires vellar-sdk >= ${X402_MINIMUM_SDK_VERSION}, but the resolved ` +
        `version is ${version}. Upgrade vellar-sdk: x402 features do not exist in ` +
        "earlier releases and there is no fallback path.",
    );
  }
}
