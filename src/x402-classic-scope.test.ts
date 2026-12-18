import { readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EXPERIMENTAL_EXPORTS, STABLE_V1_EXPORTS } from "./export-surface";

const SRC_DIR = dirname(fileURLToPath(import.meta.url));

/**
 * #1039 — scope guard for the classic-keypair x402 path.
 *
 * website/content/docs/x402.md frames the classic G-keypair path as outside
 * this SDK's scope (see website/content/docs/x402-classic-vs-smart-account.md),
 * deferring to the facilitator repo's examples/buyer-classic.mjs. This suite is
 * the lightweight audit that the absence is still intentional and documented —
 * not a silent regression or a half-finished signer someone left behind.
 */

const sourceFiles = readdirSync(SRC_DIR).filter(
  (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith(".d.ts"),
);

/** Exported binding names in a module source. */
function exportedNames(source: string): string[] {
  const names = new Set<string>();
  for (const m of source.matchAll(
    /export\s+(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|const|let|class|type|interface|enum)\s+([A-Za-z0-9_$]+)/g,
  )) {
    names.add(m[1]!);
  }
  for (const m of source.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of m[1]!.split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name) names.add(name);
    }
  }
  return [...names];
}

/** Names that would suggest a classic-keypair x402 helper. */
const CLASSIC_HELPER = /classic|g-?keypair|buyer-classic/i;

describe("classic-keypair x402 helper is intentionally absent", () => {
  it("has no classic-named module in src", () => {
    expect(sourceFiles.filter((f) => CLASSIC_HELPER.test(f))).toEqual([]);
  });

  it("exports no classic-keypair helper from any src module", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      for (const name of exportedNames(readFileSync(new URL(file, import.meta.url), "utf8"))) {
        if (CLASSIC_HELPER.test(name)) offenders.push(`${file}:${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps the documented public export surface free of classic helpers", () => {
    const all = [...STABLE_V1_EXPORTS, ...EXPERIMENTAL_EXPORTS];
    expect(all.filter((name) => CLASSIC_HELPER.test(name))).toEqual([]);
  });

  it("documents the scope boundary next to the x402 signer exports in index.ts", () => {
    const index = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    const boundary = index.match(/\/\/ x402 scope boundary:[\s\S]*?x402-types/)?.[0];
    expect(boundary).toBeDefined();
    expect(boundary).toContain("classic G-keypair");
    expect(boundary).toContain("examples/buyer-classic.mjs");
    expect(boundary).toContain("website/content/docs/x402-classic-vs-smart-account.md");
  });
});
