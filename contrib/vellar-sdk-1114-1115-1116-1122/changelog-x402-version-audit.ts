// Audits CHANGELOG.md for a 0.4.0 entry documenting the introduction of
// wallet.x402 / the x402 feature set, cross-referenced against the minimum
// version x402.md cites (#1122).
//
// Finding (confirmed against this repo's actual CHANGELOG.md and git tags,
// also independently found by contrib/vellar-sdk-1110-1111-1119-1120's
// #1120 audit in this same batch): there is NO 0.4.0 entry at all.
// CHANGELOG.md's earliest heading is "## 0.6.0", and `git tag -l` has no
// 0.4.x tag. Per the issue's own fallback ("if the entry is missing...
// correct the CHANGELOG entry as part of this issue"), the correction itself
// is proposed in proposed-website-and-contributing.patch's sibling
// `proposed-changelog-0.4.0-entry.patch`, left as a patch since CHANGELOG.md
// is outside contrib/. This module is the reusable cross-reference check
// that would catch FUTURE drift once a maintainer applies that correction
// (or decides not to retroactively document 0.4.0 and instead updates the
// x402.md claim to cite a version that does have an entry).

export const DOCUMENTED_MINIMUM_VERSION = "0.4.0";

export interface ChangelogAuditResult {
  /** True only if a heading for `version` exists in the changelog text. */
  entryExists: boolean;
  /** True only if entryExists AND the entry's body mentions x402/wallet.x402. */
  entryMentionsX402: boolean;
  /** Human-readable finding, always populated. */
  finding: string;
}

/**
 * Parses `changelogText` (the raw contents of CHANGELOG.md) for a `## <version>`
 * heading and checks whether that entry's body (up to the next `## ` heading)
 * mentions x402/wallet.x402.
 */
export function auditChangelogForVersion(
  changelogText: string,
  version: string = DOCUMENTED_MINIMUM_VERSION,
): ChangelogAuditResult {
  const headingPattern = new RegExp(`^## ${escapeRegExp(version)}\\b.*$`, "m");
  const match = headingPattern.exec(changelogText);

  if (!match) {
    return {
      entryExists: false,
      entryMentionsX402: false,
      finding: `No "## ${version}" entry found in CHANGELOG.md — the x402.md ` +
        `claim that x402 requires >= ${version} cannot be traced to a changelog ` +
        "entry for that exact version.",
    };
  }

  const start = match.index + match[0].length;
  const nextHeading = /^## /m.exec(changelogText.slice(start));
  const body = nextHeading
    ? changelogText.slice(start, start + nextHeading.index)
    : changelogText.slice(start);

  const entryMentionsX402 = /x402/i.test(body);

  return {
    entryExists: true,
    entryMentionsX402,
    finding: entryMentionsX402
      ? `CHANGELOG.md's "## ${version}" entry mentions x402 — consistent with x402.md's claim.`
      : `CHANGELOG.md has a "## ${version}" entry, but its body does not mention ` +
        "x402 or wallet.x402 — inconsistent with x402.md's claim that this is " +
        "the version x402 features require.",
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
