// The MCP payer's own minimum vellar-sdk version (#1082).
//
// x402.md documents vellar-sdk >= 0.4.0 for x402 features in general. The
// payer needs more than that: it imports the `vellar-sdk/x402-guards`,
// `vellar-sdk/x402-untrusted` and `vellar-sdk/log-level` subpaths. Measured
// against every published release (fixtures/published-vellar-sdk-exports.json):
//
//   0.4.0, 0.5.0  no x402-guards / x402-untrusted / log-level subpath at all
//   0.6.0–0.6.2   x402-guards and x402-untrusted complete, log-level missing
//
// So no published vellar-sdk satisfies the payer on `dev`. Its effective
// minimum is the first release that ships `vellar-sdk/log-level`, the next one
// cut from `dev` (0.6.3, after the published 0.6.2).

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { VellarError } from "./vellar-error";

/** The payer's effective minimum vellar-sdk. Keep in step with the doc page and package.json. */
export const MCP_PAYER_MINIMUM_VELLAR_SDK_VERSION = "0.6.3";

/** The SDK-level x402 floor from website/content/docs/x402.md, also enforced by the payer's version-guard.ts. */
export const SDK_X402_MINIMUM_VELLAR_SDK_VERSION = "0.4.0";

/** The declared dependency range admits a vellar-sdk older than the documented minimum, or cannot be read. */
export class SdkRangeInconsistentError extends VellarError {
  constructor(
    message: string,
    readonly declaredRange: string,
    readonly documentedMinimum: string,
  ) {
    super("CONFIG_PAYER_SDK_RANGE_INCONSISTENT", message);
  }
}

type Version = [number, number, number];

function parseVersion(text: string): Version | undefined {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}

export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) throw new TypeError(`not a version: ${!left ? a : b}`);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i]! > right[i]! ? 1 : -1;
  }
  return 0;
}

/**
 * The lowest version a semver range admits. Supports the forms a dependency
 * range in this repo uses: `x.y.z`, `^x.y.z`, `~x.y.z`, `>=x.y.z`, and
 * `>=x.y.z <a.b.c`. Anything wider (`*`, `latest`, `x`, `||` unions, tags,
 * `workspace:`/`file:` specifiers, open `>` bounds) returns `undefined`: its
 * lower bound is either unbounded or not knowable from the text, and either way
 * it cannot be shown to satisfy a minimum.
 */
export function rangeLowerBound(range: string): string | undefined {
  const parts = range.trim().split(/\s+/);
  if (parts.length === 0 || parts.length > 2 || range.includes("||")) return undefined;
  const m = /^(\^|~|>=|=)?(v?\d+\.\d+\.\d+)$/.exec(parts[0]!);
  if (!m) return undefined;
  if (parts.length === 2 && (m[1] !== ">=" || !/^<=?v?\d+\.\d+\.\d+$/.test(parts[1]!))) return undefined;
  return m[2]!.replace(/^v/, "");
}

/** Extracts the minimum the doc page states, from its `Minimum \`vellar-sdk\`: **x.y.z**` line. */
export function documentedMinimum(markdown: string): string | undefined {
  return /^Minimum `vellar-sdk`: \*\*(\d+\.\d+\.\d+)\*\*/m.exec(markdown)?.[1];
}

export interface RangeCheck {
  ok: boolean;
  lowerBound: string | undefined;
  problem?: string;
}

export function checkDeclaredRange(declaredRange: string | undefined, minimum: string): RangeCheck {
  if (declaredRange === undefined) {
    return { ok: false, lowerBound: undefined, problem: "package.json does not declare a vellar-sdk dependency" };
  }
  const lowerBound = rangeLowerBound(declaredRange);
  if (lowerBound === undefined) {
    return {
      ok: false,
      lowerBound,
      problem: `vellar-sdk range ${JSON.stringify(declaredRange)} has no readable lower bound`,
    };
  }
  if (compareVersions(lowerBound, minimum) < 0) {
    return {
      ok: false,
      lowerBound,
      problem:
        `vellar-sdk range ${JSON.stringify(declaredRange)} admits ${lowerBound}, below the documented ` +
        `minimum ${minimum}`,
    };
  }
  return { ok: true, lowerBound };
}

export function assertDeclaredRange(declaredRange: string | undefined, minimum: string): void {
  const result = checkDeclaredRange(declaredRange, minimum);
  if (!result.ok) {
    throw new SdkRangeInconsistentError(
      `${result.problem}. Raise the range in packages/mcp-x402-payer/package.json or correct the ` +
        "documented minimum so the two agree.",
      declaredRange ?? "",
      minimum,
    );
  }
}

/** The names a `{ a, type B, c as d }` clause takes from the source module. */
function exportedNames(clause: string): string[] {
  return clause
    .split(",")
    .map((s) => s.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]!.trim())
    .filter(Boolean);
}

/** `{ subpath: [symbols] }` the payer imports from vellar-sdk, read from its non-test sources. */
export function scanPayerSdkImports(srcDir: string): Record<string, string[]> {
  const found: Record<string, Set<string>> = {};
  const re = /import\s*\{([^}]*)\}\s*from\s*"vellar-sdk((?:\/[\w-]+)?)"/g;
  for (const file of readdirSync(srcDir)) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
    const source = readFileSync(join(srcDir, file), "utf8");
    for (const m of source.matchAll(re)) {
      const subpath = m[2] ? `.${m[2]}` : ".";
      for (const n of exportedNames(m[1]!)) (found[subpath] ??= new Set()).add(n);
    }
  }
  // errors.ts re-exports guard errors: `export { … } from "vellar-sdk/x402-guards"`.
  const reexport = /export\s*\{([^}]*)\}\s*from\s*"vellar-sdk((?:\/[\w-]+)?)"/g;
  for (const file of readdirSync(srcDir)) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
    for (const m of readFileSync(join(srcDir, file), "utf8").matchAll(reexport)) {
      const subpath = m[2] ? `.${m[2]}` : ".";
      for (const n of exportedNames(m[1]!)) (found[subpath] ??= new Set()).add(n);
    }
  }
  return Object.fromEntries(
    Object.entries(found)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, [...v].sort()]),
  );
}

export interface PublishedExports {
  required: Record<string, string[]>;
  versions: Record<string, { subpaths: string[]; present: Record<string, string[] | null> }>;
}

/** The first published version providing every required subpath and symbol, or `undefined` if none does. */
export function effectiveMinimumFromPublished(fixture: PublishedExports): string | undefined {
  const ordered = Object.keys(fixture.versions).sort(compareVersions);
  return ordered.find((v) =>
    Object.entries(fixture.required).every(([subpath, symbols]) => {
      const present = fixture.versions[v]!.present[subpath];
      return present != null && symbols.every((s) => present.includes(s));
    }),
  );
}
