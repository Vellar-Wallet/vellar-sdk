import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// #1093: extract every error-producing condition the docs pages describe, and
// cross-reference them against fixture `covers` keys. Pure functions over
// markdown text, so the failure modes are unit-testable with inline pages.

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const docsDir = path.join(repoRoot, "website/content/docs");

export interface DocCondition {
  page: string;
  label: string;
  key: string;
  source: "table" | "mention";
}

const ERROR_IDENTIFIER = /\b[A-Z][A-Za-z0-9]*Error\b/g;

function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

function isSeparator(row: string): boolean {
  return /^\|?\s*:?-{3,}/.test(row.trim());
}

export function normalizeLabel(cell: string): string {
  return cell.replace(/`/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Conditions on one page: every body row of a table whose first header cell is
 * "Error" (label = that row's first cell), plus every `SomethingError`
 * identifier anywhere on the page. A row label that is itself a bare
 * identifier and a mention of the same identifier collapse to one condition.
 */
export function extractConditions(page: string, markdown: string): DocCondition[] {
  const found = new Map<string, DocCondition>();
  const add = (label: string, source: DocCondition["source"]) => {
    const key = `${page}::${label}`;
    if (!found.has(key)) found.set(key, { page, label, key, source });
  };

  const lines = markdown.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const header = lines[i]!;
    if (!header.trim().startsWith("|") || !isSeparator(lines[i + 1] ?? "")) continue;
    const isErrorTable = cells(header)[0]?.toLowerCase() === "error";
    let j = i + 2;
    for (; j < lines.length && lines[j]!.trim().startsWith("|"); j++) {
      if (isErrorTable) {
        const label = normalizeLabel(cells(lines[j]!)[0] ?? "");
        if (label) add(label, "table");
      }
    }
    i = j - 1;
  }

  for (const match of markdown.matchAll(ERROR_IDENTIFIER)) add(match[0], "mention");
  return [...found.values()];
}

export function extractAllConditions(pages: readonly string[], read = readDocPage): DocCondition[] {
  return pages.flatMap((page) => extractConditions(page, read(page)));
}

export function readDocPage(page: string): string {
  return readFileSync(path.join(docsDir, page), "utf8");
}

export interface CoverageReport {
  /** Documented conditions no fixture covers. */
  uncovered: DocCondition[];
  /** Fixture `covers` keys that name no documented condition (stale or typo). */
  unknown: string[];
}

export function crossReference(
  conditions: readonly DocCondition[],
  scenarios: readonly { covers: readonly string[] }[],
): CoverageReport {
  const covered = new Set(scenarios.flatMap((s) => s.covers));
  const documented = new Set(conditions.map((c) => c.key));
  return {
    uncovered: conditions.filter((c) => !covered.has(c.key)),
    unknown: [...covered].filter((k) => !documented.has(k)).sort(),
  };
}

export function formatReport(report: CoverageReport): string {
  const out: string[] = [];
  for (const c of report.uncovered) {
    out.push(`no fixture covers documented condition "${c.key}" (add it to a scenario's covers in fixtures/error-scenarios.ts)`);
  }
  for (const k of report.unknown) {
    out.push(`fixture covers "${k}", which the docs no longer document`);
  }
  return out.join("\n");
}
