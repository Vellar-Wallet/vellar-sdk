import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { repoRoot } from "./doc-conditions";

// #1095: cross-reference the x402-and-agent-key error index page against the
// error classes actually declared in src. Pure helpers plus thin file readers,
// so each failure mode is unit-testable on inline sources and pages.

export const LAYERS = ["client", "facilitator", "on-chain"] as const;
export type Layer = (typeof LAYERS)[number];

export const SOURCE_URL_PREFIX = "https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/";
export const LIVE_PAGE = path.join(repoRoot, "website/content/docs/reference/x402-agent-key-errors.md");
export const PROPOSED_PAGE = path.join(repoRoot, "contrib/vellar-sdk-1091-1093-1094-1095/proposed/x402-agent-key-errors.md");

/** The family: every non-test source file named x402*.ts, plus agents-facade.ts. */
export function isFamilyFile(fileName: string): boolean {
  if (fileName.endsWith(".test.ts") || fileName.endsWith(".d.ts")) return false;
  return /^x402[\w-]*\.ts$/.test(fileName) || fileName === "agents-facade.ts";
}

export interface DeclaredError {
  name: string;
  file: string;
}

const CLASS_DECLARATION = /^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z0-9_]+Error)\s+extends\s+[A-Za-z0-9_.]+/gm;

export function declaredErrors(file: string, source: string): DeclaredError[] {
  return [...source.matchAll(CLASS_DECLARATION)].map((m) => ({ name: m[1]!, file }));
}

export function scanFamily(srcDir: string): DeclaredError[] {
  return readdirSync(srcDir)
    .filter(isFamilyFile)
    .sort()
    .flatMap((file) => declaredErrors(file, readFileSync(path.join(srcDir, file), "utf8")));
}

export interface IndexEntry {
  name: string;
  layer: string;
  condition: string;
  sources: string[];
}

/** Rows of the first table whose header starts `| Error | Layer |`. */
export function parseIndex(markdown: string): IndexEntry[] {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((l) => /^\|\s*Error\s*\|\s*Layer\s*\|/i.test(l.trim()));
  if (start < 0) return [];
  const entries: IndexEntry[] = [];
  for (let i = start + 2; i < lines.length && lines[i]!.trim().startsWith("|"); i++) {
    const cells = lines[i]!.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    const name = (cells[0] ?? "").replace(/`/g, "");
    const sources = [...(cells[3] ?? "").matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]!);
    entries.push({ name, layer: (cells[1] ?? "").replace(/`/g, ""), condition: cells[2] ?? "", sources });
  }
  return entries;
}

export function sourceFileOf(url: string): string | undefined {
  return url.startsWith(SOURCE_URL_PREFIX) ? url.slice(SOURCE_URL_PREFIX.length) : undefined;
}

export interface IndexProblem {
  kind: "unindexed" | "stale" | "duplicate" | "bad-layer" | "no-condition" | "bad-source" | "missing-source";
  name: string;
  detail: string;
}

export function checkIndex(declared: readonly DeclaredError[], entries: readonly IndexEntry[]): IndexProblem[] {
  const problems: IndexProblem[] = [];
  const byName = new Map<string, IndexEntry>();
  for (const entry of entries) {
    if (byName.has(entry.name)) {
      problems.push({ kind: "duplicate", name: entry.name, detail: "listed more than once" });
    }
    byName.set(entry.name, entry);
    if (!(LAYERS as readonly string[]).includes(entry.layer)) {
      problems.push({ kind: "bad-layer", name: entry.name, detail: `layer "${entry.layer}" is not one of ${LAYERS.join(", ")}` });
    }
    if (!entry.condition) {
      problems.push({ kind: "no-condition", name: entry.name, detail: "no triggering condition" });
    }
    for (const url of entry.sources) {
      const file = sourceFileOf(url);
      if (!file || !declared.some((d) => d.name === entry.name && d.file === file)) {
        problems.push({ kind: "bad-source", name: entry.name, detail: `source link ${url} does not declare ${entry.name}` });
      }
    }
  }

  const declaredNames = new Set(declared.map((d) => d.name));
  for (const d of declared) {
    const entry = byName.get(d.name);
    if (!entry) {
      if (!problems.some((p) => p.kind === "unindexed" && p.name === d.name)) {
        problems.push({ kind: "unindexed", name: d.name, detail: `declared in src/${d.file} but has no index entry` });
      }
    } else if (!entry.sources.some((u) => sourceFileOf(u) === d.file)) {
      problems.push({ kind: "missing-source", name: d.name, detail: `declared in src/${d.file} but the entry does not link it` });
    }
  }
  for (const entry of entries) {
    if (!declaredNames.has(entry.name)) {
      problems.push({ kind: "stale", name: entry.name, detail: "indexed but no longer declared in the family" });
    }
  }
  return problems;
}

/** The published page once the docs patch lands, else the proposed copy. */
export function indexPagePath(): string {
  return existsSync(LIVE_PAGE) ? LIVE_PAGE : PROPOSED_PAGE;
}

export function formatProblems(problems: readonly IndexProblem[]): string {
  return problems.map((p) => `${p.kind}: ${p.name}: ${p.detail}`).join("\n");
}
