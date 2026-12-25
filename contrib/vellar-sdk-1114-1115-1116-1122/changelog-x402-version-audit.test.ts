import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { auditChangelogForVersion, DOCUMENTED_MINIMUM_VERSION } from "./changelog-x402-version-audit.js";

describe("auditChangelogForVersion (#1122)", () => {
  it("confirms, against this repo's REAL CHANGELOG.md, that no 0.4.0 entry exists", () => {
    const changelogPath = resolve(import.meta.dirname, "../../CHANGELOG.md");
    const changelogText = readFileSync(changelogPath, "utf8");

    const result = auditChangelogForVersion(changelogText, DOCUMENTED_MINIMUM_VERSION);

    expect(result.entryExists).toBe(false);
    expect(result.finding).toContain(DOCUMENTED_MINIMUM_VERSION);
  });

  it("finds a matching entry and flags whether it mentions x402", () => {
    const fixture = [
      "# Changelog",
      "",
      "## 0.5.0 — 2026-01-01",
      "",
      "### Added",
      "- Something unrelated.",
      "",
      "## 0.4.0 — 2025-12-01",
      "",
      "### Added",
      "- Introduces wallet.x402 for agentic payments.",
      "",
      "## 0.3.0 — 2025-11-01",
      "",
      "- Earlier stuff.",
    ].join("\n");

    const result = auditChangelogForVersion(fixture, "0.4.0");

    expect(result.entryExists).toBe(true);
    expect(result.entryMentionsX402).toBe(true);
  });

  it("flags an existing entry that does NOT mention x402 as inconsistent", () => {
    const fixture = [
      "# Changelog",
      "",
      "## 0.4.0 — 2025-12-01",
      "",
      "### Added",
      "- Some unrelated feature with no mention of the payment protocol.",
      "",
      "## 0.3.0 — 2025-11-01",
      "- Earlier stuff.",
    ].join("\n");

    const result = auditChangelogForVersion(fixture, "0.4.0");

    expect(result.entryExists).toBe(true);
    expect(result.entryMentionsX402).toBe(false);
    expect(result.finding).toMatch(/inconsistent/);
  });

  it("stops at the next heading rather than scanning the whole file", () => {
    const fixture = [
      "## 0.4.0 — 2025-12-01",
      "- An unrelated bug fix with no mention of the payment protocol.",
      "",
      "## 0.3.0 — 2025-11-01",
      "- x402 appears ONLY here, in this OLDER, unrelated entry.",
    ].join("\n");

    const result = auditChangelogForVersion(fixture, "0.4.0");

    expect(result.entryMentionsX402).toBe(false);
  });
});
