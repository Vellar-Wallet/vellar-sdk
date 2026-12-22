import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// #1088: every typed error in the SDK must carry a code value no other error
// class shares, so a caller can branch on it reliably.
//
// The SDK has no shared base error type and no per-class `code` field: the
// value callers branch on is `error.name`, which each constructor sets to a
// string literal. That literal is the error's code here. A subclass that never
// assigns `this.name` inherits its parent's code, which this module resolves,
// so a forgotten assignment shows up as a collision rather than passing quietly.
//
// UNIQUENESS REQUIREMENT: no two distinct error classes may resolve to the same
// code. Add a new error class with its own `this.name = "<ClassName>"`.

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export interface ErrorClassEntry {
  className: string;
  /** Repo-relative path of the declaring file. */
  file: string;
  parent: string;
  /** The `this.name` literal the class assigns itself, if any. */
  ownName: string | undefined;
}

export interface ResolvedErrorCode extends ErrorClassEntry {
  /** The `name` an instance carries: its own literal, else its parent's code. */
  code: string;
}

export interface CodeCollision {
  code: string;
  classes: ResolvedErrorCode[];
}

const CLASS_DECL = /export\s+class\s+(\w+)\s+extends\s+(\w+)\s*\{/g;
const NAME_ASSIGN = /this\.name\s*=\s*["'`]([^"'`]+)["'`]/;

/** Extract every exported `class X extends <...>Error` from one source file. */
export function extractErrorClasses(file: string, source: string): ErrorClassEntry[] {
  const out: ErrorClassEntry[] = [];
  const decls = [...source.matchAll(CLASS_DECL)];
  decls.forEach((m, i) => {
    const [, className, parent] = m;
    if (!className || !parent || !/Error$/.test(parent)) return;
    const end = decls[i + 1]?.index ?? source.length;
    const body = source.slice(m.index, end);
    out.push({ className, file, parent, ownName: NAME_ASSIGN.exec(body)?.[1] });
  });
  return out;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === "node_modules" ? [] : sourceFiles(full);
    return /\.ts$/.test(d.name) && !/\.test\.ts$|\.d\.ts$|test-fixtures\.ts$/.test(d.name)
      ? [full]
      : [];
  });
}

/** Scan the SDK's own source and the workspace packages' sources. */
export function scanSdkErrorClasses(root = repoRoot): ErrorClassEntry[] {
  const dirs = [path.join(root, "src")];
  for (const pkg of readdirSync(path.join(root, "packages"))) {
    dirs.push(path.join(root, "packages", pkg, "src"));
  }
  return dirs.flatMap((dir) => {
    let files: string[];
    try {
      files = sourceFiles(dir);
    } catch {
      return [];
    }
    return files.flatMap((f) =>
      extractErrorClasses(path.relative(root, f).split(path.sep).join("/"), readFileSync(f, "utf8")),
    );
  });
}

/**
 * Resolve each class's effective code. A class with no own `this.name` takes
 * its parent's code (looked up by class name within the scanned set); a class
 * whose chain reaches a built-in (`Error`, `TypeError`) without any assignment
 * resolves to that built-in's name.
 */
export function resolveCodes(entries: readonly ErrorClassEntry[]): ResolvedErrorCode[] {
  const byName = new Map<string, ErrorClassEntry[]>();
  for (const e of entries) byName.set(e.className, [...(byName.get(e.className) ?? []), e]);

  function codeOf(e: ErrorClassEntry, seen: Set<ErrorClassEntry>): string {
    if (e.ownName !== undefined) return e.ownName;
    if (seen.has(e)) return e.className;
    seen.add(e);
    const parents = byName.get(e.parent) ?? [];
    const parent = parents.find((p) => p.file === e.file) ?? parents[0];
    return parent ? codeOf(parent, seen) : e.parent;
  }

  return entries.map((e) => ({ ...e, code: codeOf(e, new Set()) }));
}

/** Codes claimed by more than one distinct class declaration. */
export function findCollisions(resolved: readonly ResolvedErrorCode[]): CodeCollision[] {
  const byCode = new Map<string, ResolvedErrorCode[]>();
  for (const r of resolved) byCode.set(r.code, [...(byCode.get(r.code) ?? []), r]);
  return [...byCode.entries()]
    .filter(([, classes]) => classes.length > 1)
    .map(([code, classes]) => ({ code, classes }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

/** A stable key for one collision: the code plus every declaring site, sorted. */
export function collisionKey(c: CodeCollision): string {
  const sites = c.classes.map((k) => `${k.file}#${k.className}`).sort();
  return `${c.code} <- ${sites.join(", ")}`;
}

/**
 * Collisions present on `dev` when this check landed, each with a written
 * reason. The test fails on any collision NOT listed here, and on any entry
 * here that no longer collides (so a fix forces this list to shrink).
 */
export const KNOWN_COLLISIONS: ReadonlyArray<{ key: string; why: string }> = [
  {
    key: "FeeExceedsMaximumError <- src/x402-client.ts#FeeExceedsMaximumError, src/x402-types.ts#FeeExceedsMaximumError",
    why:
      "BUG, not by design. Two unrelated classes with different constructors. x402-client.ts throws " +
      "its own copy, so `instanceof` against the x402-types.ts export (the one the facade's types " +
      "name) is false, which is why src/x402-client.test.ts's fee_exceeds_maximum tests fail on dev. " +
      "Fix belongs in src/ (one class, re-exported); listed here only until a maintainer lands it.",
  },
  {
    key: "X402SdkVersionError <- packages/cli/src/version-guard.ts#X402SdkVersionError, packages/mcp-x402-payer/src/version-guard.ts#X402SdkVersionError",
    why:
      "One logical error vendored into two separately published packages on purpose (the guard must " +
      "run when the resolved vellar-sdk is too old to import from). The files differ by one word of " +
      "message text. Never loaded side by side in one process, so sharing the code is intended.",
  },
];

export function formatCollision(c: CodeCollision): string {
  const sites = c.classes.map((k) => `  - ${k.className} in ${k.file}`).join("\n");
  return `error code "${c.code}" is shared by ${c.classes.length} classes:\n${sites}`;
}
