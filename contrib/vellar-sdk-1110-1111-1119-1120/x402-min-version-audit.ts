// Audits the documented "requires vellar-sdk >= 0.4.0" claim
// (website/content/docs/x402.md) against what this repo can actually verify.
//
// Verification approach chosen (documented per #1120's acceptance criteria):
// neither a `v0.4.0` git tag nor a CHANGELOG.md entry for 0.4.0 exists in this
// repo (CHANGELOG.md's earliest entry is 0.6.0; `git tag -l` has no 0.4.x).
// Checking out or diffing against the literal 0.4.0 baseline is therefore not
// practically testable here. Per the issue's own fallback, this module
// instead audits the CURRENT capability set wallet.x402 must expose at a
// minimum for the 0.4.0 claim to still be meaningful, and records the gap
// explicitly rather than silently assuming the tag exists.

export const DOCUMENTED_MINIMUM_VERSION = "0.4.0";

export interface VersionAuditResult {
  /** True if a 0.4.0 CHANGELOG entry or git tag was found (always false here; see module doc). */
  historicalBaselineVerifiable: boolean;
  /** The reason historicalBaselineVerifiable is false, when it is. */
  limitation?: string;
  /** Whether the CURRENT wallet.x402 facade exposes both documented methods. */
  currentCapabilitiesPresent: boolean;
  missingCapabilities: string[];
}

const REQUIRED_X402_METHODS = ["fetch", "createPayment"] as const;

/**
 * `facade` is the real `wallet.x402` object (or any object with the same
 * shape) from a constructed wallet, or the facade factory's output directly.
 */
export function auditX402MinimumVersionClaim(facade: {
  fetch?: unknown;
  createPayment?: unknown;
}): VersionAuditResult {
  const missingCapabilities = REQUIRED_X402_METHODS.filter(
    (method) => typeof facade[method] !== "function",
  );

  return {
    historicalBaselineVerifiable: false,
    limitation:
      `No v${DOCUMENTED_MINIMUM_VERSION} git tag and no CHANGELOG.md entry for ` +
      `${DOCUMENTED_MINIMUM_VERSION} exist in this repo (CHANGELOG.md's earliest ` +
      "entry is 0.6.0) — the documented minimum cannot be checked out or diffed " +
      "against directly. This audit instead verifies the capability set the " +
      "0.4.0 claim promises is present in the CURRENT codebase.",
    currentCapabilitiesPresent: missingCapabilities.length === 0,
    missingCapabilities,
  };
}
