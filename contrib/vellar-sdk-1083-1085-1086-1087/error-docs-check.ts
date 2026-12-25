// #1085: every exported Error subclass in src must have an entry in
// website/content/docs/reference/error-codes.md. Pure helpers plus thin file
// readers, so each failure mode is unit-testable on inline sources and pages.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BATCH_ERRORS } from "./batch-errors";

export const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, "../..");
export const LIVE_PAGE = path.join(repoRoot, "website/content/docs/reference/error-codes.md");
export const PROPOSED_PAGE = path.join(here, "proposed/error-codes.md");
export const GENERATED_BEGIN = "<!-- BEGIN GENERATED: batch-errors -->";

/**
 * Error classes exported from src before this batch that error-codes.md has
 * never documented. Frozen: the list may only shrink. A class documented later
 * must be removed from here, and a NEW class can never be added; it needs a
 * page entry in the same pull request.
 */
export const KNOWN_UNDOCUMENTED: readonly string[] = [
  "AgentsNotConfiguredError",
  "AuthEntryMismatchError",
  "BatchBalanceSizeError",
  "BudgetAttributeDeniedError",
  "CapabilityDeniedError",
  "CatalogEntryUnverifiableError",
  "CircuitOpenError",
  "FeeSponsorshipConfigError",
  "InvalidAgentInputError",
  "InvalidAmountError",
  "InvalidBudgetAttributeRuleError",
  "InvalidCapabilityRuleError",
  "InvalidRecipientError",
  "InvalidSigningConfigError",
  "OperatorConfigError",
  "PasskeyBrowserRequiredError",
  "PolicyApiError",
  "PolicyListFilterError",
  "PolicyNotDeployableError",
  "RateLimitError",
  "RequestSigningUnavailableError",
  "SettlementAlreadySettledError",
  "SettlementAmountMismatchError",
  "SettlementFailureError",
  "SettlementInvalidSignatureError",
  "SettlementSubmissionFailedError",
  "SettlementTransactionFailedError",
  "SettlementVerificationFailedError",
  "TransactionTimeoutError",
  "WalletApiError",
  "WalletNetworkMismatchError",
  "WalletNotReadyError",
];

export interface DeclaredError {
  name: string;
  file: string;
}

const EXPORTED_CLASS = /^export\s+class\s+([A-Za-z0-9_]+)\s+extends\s+([A-Za-z0-9_.]+)/gm;

/**
 * Exported concrete classes extending `Error` (or another `*Error`). Abstract
 * bases such as the shared base type are never thrown, so they need no entry.
 */
export function exportedErrorClasses(file: string, source: string): DeclaredError[] {
  return [...source.matchAll(EXPORTED_CLASS)]
    .filter((m) => /(?:^|\.)[A-Za-z]*Error$/.test(m[2]!))
    .map((m) => ({ name: m[1]!, file }));
}

function isSourceFile(name: string): boolean {
  return name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts");
}

/** Every exported error class under `srcDir`, recursively, sorted by file. */
export function scanSourceTree(srcDir: string, root = repoRoot): DeclaredError[] {
  const out: DeclaredError[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (isSourceFile(entry.name)) {
        const rel = path.relative(root, full).split(path.sep).join("/");
        out.push(...exportedErrorClasses(rel, readFileSync(full, "utf8")));
      }
    }
  };
  walk(srcDir);
  return out;
}

/** What CI checks: src, plus batch errors still waiting in contrib for their src patch. */
export function declaredForCheck(): DeclaredError[] {
  const declared = scanSourceTree(path.join(repoRoot, "src"));
  const names = new Set(declared.map((d) => d.name));
  for (const e of BATCH_ERRORS) {
    if (e.declaredIn.startsWith("contrib/") && !names.has(e.name)) {
      declared.push({ name: e.name, file: e.declaredIn });
    }
  }
  return declared;
}

/**
 * Error names with an entry on the page: the backticked class in the first cell
 * of a table row, or in a heading. A passing mention in prose is not an entry.
 */
export function documentedErrors(markdown: string): Set<string> {
  const names = new Set<string>();
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    let scope: string | undefined;
    if (line.startsWith("|")) scope = line.replace(/^\|/, "").split("|")[0];
    else if (/^#{1,6}\s/.test(line)) scope = line;
    if (!scope) continue;
    for (const m of scope.matchAll(/`([A-Z][A-Za-z0-9_]*Error)`/g)) names.add(m[1]!);
  }
  return names;
}

export interface DocProblem {
  kind: "undocumented" | "allowlist-stale" | "allowlist-not-declared";
  name: string;
  detail: string;
}

export function checkErrorDocs(
  declared: readonly DeclaredError[],
  documented: ReadonlySet<string>,
  knownUndocumented: readonly string[] = KNOWN_UNDOCUMENTED,
): DocProblem[] {
  const problems: DocProblem[] = [];
  const allow = new Set(knownUndocumented);
  const declaredNames = new Set(declared.map((d) => d.name));
  const seen = new Set<string>();
  for (const d of declared) {
    if (seen.has(d.name)) continue;
    seen.add(d.name);
    if (!documented.has(d.name) && !allow.has(d.name)) {
      problems.push({
        kind: "undocumented",
        name: d.name,
        detail: `exported from ${d.file} but has no entry in error-codes.md`,
      });
    }
  }
  for (const name of allow) {
    if (documented.has(name)) {
      problems.push({
        kind: "allowlist-stale",
        name,
        detail: "is documented now; remove it from KNOWN_UNDOCUMENTED",
      });
    } else if (!declaredNames.has(name)) {
      problems.push({
        kind: "allowlist-not-declared",
        name,
        detail: "is no longer exported from src; remove it from KNOWN_UNDOCUMENTED",
      });
    }
  }
  return problems;
}

/** The live page once the docs patch lands, else the proposed copy. */
export function errorCodesPagePath(): string {
  return readFileSync(LIVE_PAGE, "utf8").includes(GENERATED_BEGIN) || !existsSync(PROPOSED_PAGE)
    ? LIVE_PAGE
    : PROPOSED_PAGE;
}

export function formatProblems(problems: readonly DocProblem[]): string {
  return problems.map((p) => `${p.kind}: ${p.name} ${p.detail}`).join("\n");
}
