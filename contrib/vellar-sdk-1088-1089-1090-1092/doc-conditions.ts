import { readFileSync } from "node:fs";
import path from "node:path";
import { repoRoot } from "./error-codes";

// The documented error conditions on a docs page, derived from the markdown so
// a new condition added to the page fails fixture-coverage.test.ts until a
// fixture covers it. A condition's key is "<page>::<label>", where label is:
//   - any `SomethingError` identifier on the page,
//   - any facilitator reason code (`invalid_...`) on the page,
//   - the first cell of each body row of a table whose first header is "Error",
//   - a heading listed in DOCUMENTED_ERROR_SECTIONS for that page (a failure
//     mode the page describes in prose without naming an error class).

export const docsDir = path.join(repoRoot, "website/content/docs");

/** Prose-only failure modes, by page. Each heading must exist on its page. */
export const DOCUMENTED_ERROR_SECTIONS: Readonly<Record<string, readonly string[]>> = {
  "x402.md": ["Auth entry expiration"],
};

const ERROR_IDENTIFIER = /\b[A-Z][A-Za-z0-9]*Error\b/g;
const FACILITATOR_CODE = /\binvalid_[a-z0-9_]+\b/g;

function cells(row: string): string[] {
  return row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
}

const isSeparator = (row: string) => /^\|?\s*:?-{3,}/.test(row.trim());
const normalize = (cell: string) => cell.replace(/`/g, "").replace(/\s+/g, " ").trim();

export function extractConditions(page: string, markdown: string): string[] {
  const found = new Set<string>();
  const add = (label: string) => found.add(`${page}::${label}`);
  const lines = markdown.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.trim().startsWith("|") || !isSeparator(lines[i + 1] ?? "")) continue;
    const errorTable = cells(lines[i]!)[0]?.toLowerCase() === "error";
    let j = i + 2;
    for (; j < lines.length && lines[j]!.trim().startsWith("|"); j++) {
      const label = normalize(cells(lines[j]!)[0] ?? "");
      if (errorTable && label) add(label);
    }
    i = j - 1;
  }

  for (const m of markdown.matchAll(ERROR_IDENTIFIER)) add(m[0]);
  for (const m of markdown.matchAll(FACILITATOR_CODE)) add(m[0]);

  const headings = new Set(
    lines.filter((l) => /^#{1,6}\s/.test(l)).map((l) => l.replace(/^#+\s*/, "").trim()),
  );
  for (const section of DOCUMENTED_ERROR_SECTIONS[page] ?? []) {
    if (!headings.has(section)) {
      throw new Error(`${page} no longer has a "${section}" heading; update DOCUMENTED_ERROR_SECTIONS`);
    }
    add(section);
  }
  return [...found].sort();
}

export function readDocPage(page: string): string {
  return readFileSync(path.join(docsDir, page), "utf8");
}

export interface CoverageReport {
  /** Documented conditions no fixture covers. */
  uncovered: string[];
  /** Fixture `covers` keys the docs do not document (stale or misspelled). */
  unknown: string[];
}

export function crossReference(
  documented: readonly string[],
  fixtures: readonly { covers: readonly string[] }[],
): CoverageReport {
  const covered = new Set(fixtures.flatMap((f) => f.covers));
  const docs = new Set(documented);
  return {
    uncovered: documented.filter((c) => !covered.has(c)),
    unknown: [...covered].filter((c) => !docs.has(c)).sort(),
  };
}
