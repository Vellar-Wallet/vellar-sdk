// Static scan of exported Error subclasses (#1084).
//
// Static rather than runtime on purpose: instantiating every exported error to
// inspect it needs constructor arguments the scan cannot know, and a class that
// is exported from a module but not re-exported from an entry point would be
// missed by walking the entry points. Reading the source finds every
// `export class X extends Y`, resolves Y within the scanned files, and reports
// whether each chain reaches Error through VellarError.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface ScannedErrorClass {
  name: string;
  file: string;
  /** Direct base class as written. */
  base: string;
  /** Chain from the class up to `Error`, inclusive of both ends. */
  chain: string[];
  /** The chain passes through VellarError. */
  extendsVellarError: boolean;
  /** The class body assigns `this.name = "<its own name>"` (or VellarError does it for it). */
  setsOwnName: boolean;
  /** The class body declares or assigns a `code`. */
  declaresCode: boolean;
}

export interface ScanResult {
  errors: ScannedErrorClass[];
  /** Exported classes whose base could not be resolved to Error or another scanned class. */
  unresolved: Array<{ name: string; file: string; base: string }>;
}

const CLASS_RE = /^export\s+(?:abstract\s+)?class\s+(\w+)(?:<[^>{]*>)?\s+extends\s+([\w.]+)/gm;
const BASE_NAMES = new Set(["Error", "VellarError"]);

/** Non-test TypeScript sources directly inside `dir`. */
export function sourceFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith(".d.ts"))
    .map((f) => join(dir, f));
}

function classBody(source: string, start: number): string {
  const end = source.indexOf("\n}", start);
  return source.slice(start, end === -1 ? undefined : end);
}

export function scanErrorClasses(files: string[]): ScanResult {
  const declared = new Map<string, { file: string; base: string; body: string }>();
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const m of source.matchAll(CLASS_RE)) {
      declared.set(m[1]!, { file, base: m[2]!, body: classBody(source, m.index!) });
    }
  }

  const errors: ScannedErrorClass[] = [];
  const unresolved: ScanResult["unresolved"] = [];

  for (const [name, info] of declared) {
    const chain = [name];
    let current = info.base;
    let ok = false;
    while (chain.length < 32) {
      chain.push(current);
      if (current === "Error") {
        ok = true;
        break;
      }
      if (current === "VellarError" && !declared.has("VellarError")) {
        chain.push("Error");
        ok = true;
        break;
      }
      const next = declared.get(current);
      if (!next) break;
      current = next.base;
    }
    if (!ok) {
      // Not an error class at all, or one whose base lives outside the scan.
      if (BASE_NAMES.has(info.base) || /Error$/.test(info.base)) {
        unresolved.push({ name, file: info.file, base: info.base });
      }
      continue;
    }
    const extendsVellarError = chain.includes("VellarError");
    const ownName = new RegExp(`this\\.name\\s*=\\s*["'\`]${name}["'\`]`).test(info.body);
    errors.push({
      name,
      file: info.file,
      base: info.base,
      chain,
      extendsVellarError,
      setsOwnName: ownName || extendsVellarError,
      declaresCode:
        extendsVellarError || /\breadonly\s+code\b|\bthis\.code\s*=|\bcode\s*[:=]/.test(info.body),
    });
  }

  errors.sort((a, b) => a.name.localeCompare(b.name));
  return { errors, unresolved };
}
