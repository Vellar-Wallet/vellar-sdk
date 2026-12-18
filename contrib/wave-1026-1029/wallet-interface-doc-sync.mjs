// Doc-to-type consistency check for the public VellarWallet interface
// (issues #1027 and #1028).
//
// Compares the member names of the real `VellarWallet` interface against the
// interface documented in `website/content/docs/wallet-methods.md`, and fails
// with the specific member name(s) that are out of sync — never a generic diff.
//
// Source of truth for the real type: the built `.d.ts` when present, otherwise
// the `interface VellarWallet` declaration in `src/client.ts` (same shape).

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export const DOC_PATH = "website/content/docs/wallet-methods.md";
export const SOURCE_INTERFACE_PATH = "src/client.ts";
export const BUILT_DTS_PATH = "dist/index.d.ts";

/** Extract the body of `interface <name> { … }`, brace-depth aware. */
export function extractInterfaceBody(source, name) {
  const header = new RegExp(`(?:export\\s+)?interface\\s+${name}\\s*\\{`);
  const match = header.exec(source);
  if (!match) {
    throw new Error(`interface ${name} not found in source`);
  }
  const open = source.indexOf("{", match.index + match[0].length - 1);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error(`interface ${name} has no closing brace`);
}

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

/**
 * Member names of a TypeScript interface body: `name`, `readonly name`,
 * `name(`, `name?`, `name:`. Method parameters and nested object literals are
 * ignored because only top-level lines are scanned after comment stripping.
 */
export function memberNamesFromBody(body) {
  const names = new Set();
  for (const line of stripComments(body).split("\n")) {
    const m = /^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)\s*[?:(]/.exec(line);
    if (m && m[1]) names.add(m[1]);
  }
  return names;
}

/** Parse a fenced ```ts block that declares `interface <name>`. */
export function parseDocumentedInterface(markdown, name) {
  const fences = [...markdown.matchAll(/```(?:ts|typescript)\n([\s\S]*?)```/g)].map((m) => m[1]);
  for (const block of fences) {
    if (new RegExp(`interface\\s+${name}\\s*\\{`).test(block)) {
      return memberNamesFromBody(extractInterfaceBody(block, name));
    }
  }
  throw new Error(`documented interface ${name} not found in any ts fence`);
}

/** Read the real VellarWallet members: built .d.ts if present, else source. */
export function readRealMembers(root = repoRoot) {
  const dts = path.join(root, BUILT_DTS_PATH);
  if (existsSync(dts)) {
    return {
      origin: BUILT_DTS_PATH,
      members: memberNamesFromBody(extractInterfaceBody(readFileSync(dts, "utf8"), "VellarWallet")),
    };
  }
  const source = path.join(root, SOURCE_INTERFACE_PATH);
  return {
    origin: SOURCE_INTERFACE_PATH,
    members: memberNamesFromBody(extractInterfaceBody(readFileSync(source, "utf8"), "VellarWallet")),
  };
}

export function readDocumentedMembers(root = repoRoot) {
  const doc = path.join(root, DOC_PATH);
  return parseDocumentedInterface(readFileSync(doc, "utf8"), "VellarWallet");
}

/**
 * Compare real vs documented members.
 * @returns {{ missingFromType: string[], undocumented: string[] }}
 *   `missingFromType` — documented but absent from the real type.
 *   `undocumented`   — present on the real type but not documented.
 */
export function compareMembers(real, documented) {
  return {
    missingFromType: [...documented].filter((name) => !real.has(name)).sort(),
    undocumented: [...real].filter((name) => !documented.has(name)).sort(),
  };
}

/** Human-readable failure text naming every out-of-sync member. */
export function formatMismatch({ missingFromType, undocumented }, origin) {
  const lines = ["VellarWallet interface is out of sync with wallet-methods.md"];
  lines.push(`  real type source: ${origin}`);
  for (const name of missingFromType) {
    lines.push(`  - documented member \`${name}\` is missing from the real type`);
  }
  for (const name of undocumented) {
    lines.push(`  - real member \`${name}\` is not documented in wallet-methods.md`);
  }
  lines.push(
    "A VellarWallet interface change requires a matching wallet-methods.md update in the same pull request.",
  );
  return lines.join("\n");
}

export function checkWalletInterfaceDocSync(root = repoRoot) {
  const real = readRealMembers(root);
  const documented = readDocumentedMembers(root);
  const mismatch = compareMembers(real.members, documented);
  return {
    ok: mismatch.missingFromType.length === 0 && mismatch.undocumented.length === 0,
    origin: real.origin,
    realMembers: real.members,
    documentedMembers: documented,
    ...mismatch,
  };
}

function main() {
  const result = checkWalletInterfaceDocSync();
  if (result.ok) {
    console.log(
      `VellarWallet doc-to-type sync OK (${result.origin}: ${result.realMembers.size} members)`,
    );
    return;
  }
  console.error(formatMismatch(result, result.origin));
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main();
}
