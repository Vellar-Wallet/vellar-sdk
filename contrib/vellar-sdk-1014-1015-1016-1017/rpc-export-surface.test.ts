// Issue #1017: export-surface contract for createRpcBalanceReader.
//
//   - It IS exported from the `vellar-sdk/rpc` subpath
//     (package.json exports["./rpc"].source -> ./src/rpc.ts).
//   - It is NOT exported from the root `vellar-sdk` entry
//     (package.json exports["."].source -> ./src/index.ts).
//
// This is deliberate: src/index.ts carries the comment "balances-rpc is
// intentionally NOT re-exported here — import it from "vellar-sdk/rpc" so
// stellar-sdk stays out of bundles that don't need it". This file pins that
// decision so a future `export * from "./balances-rpc"` in the root barrel
// fails here. Functional behaviour of the reader is covered elsewhere
// (contrib/balances-rpc-trustlines.test.ts,
// contrib/vellar-sdk-1019-1023-1024-1025/balances-rpc-zero-trustline.test.ts);
// this file only checks where the symbol is exported from.
//
// `vellar-sdk` and `vellar-sdk/rpc` resolve to the `source` files of the
// exports map via vitest.alias.ts, so the runtime imports exercise the same
// modules the published subpaths are built from.
//
// The root side is checked two ways:
//   - statically, by walking every relative import/re-export reachable from
//     src/index.ts and asserting src/balances-rpc.ts and src/rpc.ts are never
//     reached. This works even when the root entry cannot be loaded.
//   - at runtime, by importing `vellar-sdk` and inspecting its keys. On the
//     current `dev` the root entry does not load (src/index.ts re-exports
//     files that do not exist, and src/x402-signer.ts has a broken doc
//     comment), so the runtime cases skip until it does. The static walk
//     still runs and still guards the contract in the meantime.

import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8")) as {
  exports: Record<string, { source?: string }>;
};

const RPC_ONLY_MODULES = ["src/balances-rpc.ts", "src/rpc.ts"];

/** Relative specifiers from `import ... from`, `export ... from` and bare `import "..."`. */
function relativeSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const re = /(?:^|[\s;])(?:import|export)\s[^"';]*?from\s*["'](\.[^"']+)["']|(?:^|[\s;])import\s*["'](\.[^"']+)["']/g;
  for (const m of source.matchAll(re)) specs.push((m[1] ?? m[2])!);
  return specs;
}

/** Every source file reachable from `entry` through relative imports. */
function reachableFrom(entry: string): { files: Set<string>; missing: Set<string> } {
  const files = new Set<string>();
  const missing = new Set<string>();
  const queue = [resolve(repoRoot, entry)];
  while (queue.length > 0) {
    const file = queue.pop()!;
    const rel = relative(repoRoot, file);
    if (files.has(rel)) continue;
    files.add(rel);
    for (const spec of relativeSpecifiers(readFileSync(file, "utf8"))) {
      const base = resolve(dirname(file), spec);
      const hit = [base, `${base}.ts`, `${base}/index.ts`].find(
        (p) => p.endsWith(".ts") && existsSync(p),
      );
      if (hit) queue.push(hit);
      else missing.add(relative(repoRoot, base));
    }
  }
  return { files, missing };
}

const rootGraph = reachableFrom("src/index.ts");

const rootLoad: { ok: true; mod: Record<string, unknown> } | { ok: false; error: unknown } =
  await import("vellar-sdk").then(
    (mod: Record<string, unknown>) => ({ ok: true as const, mod }),
    (error: unknown) => ({ ok: false as const, error }),
  );

describe("createRpcBalanceReader export surface (#1017)", () => {
  it("maps the subpaths under test to the expected source entries", () => {
    expect(pkg.exports["./rpc"]?.source).toBe("./src/rpc.ts");
    expect(pkg.exports["."]?.source).toBe("./src/index.ts");
  });

  it("is exported from the vellar-sdk/rpc subpath", async () => {
    const rpcEntry: Record<string, unknown> = await import("vellar-sdk/rpc");
    expect(rpcEntry.createRpcBalanceReader).toBeTypeOf("function");
    // nativeToken is the other runtime export of src/balances-rpc.ts.
    expect(rpcEntry.nativeToken).toBeTypeOf("function");
  });

  it("is not reachable from the root entry's module graph", () => {
    for (const module of RPC_ONLY_MODULES) {
      expect(rootGraph.files.has(module), `${module} reachable from src/index.ts`).toBe(false);
    }
    // Sanity: the walk really covered the root barrel, including balances.
    expect(rootGraph.files.has("src/index.ts")).toBe(true);
    expect(rootGraph.files.has("src/balances.ts")).toBe(true);
  });

  it("is not declared by any module the root entry reaches", () => {
    const declaring = [...rootGraph.files].filter((file) =>
      /export\s+(?:async\s+)?function\s+createRpcBalanceReader\b|export\s*\{[^}]*\bcreateRpcBalanceReader\b/.test(
        readFileSync(resolve(repoRoot, file), "utf8"),
      ),
    );
    expect(declaring).toEqual([]);
  });

  it.skipIf(!rootLoad.ok)("is not exported from the loaded root vellar-sdk entry", () => {
    const root = (rootLoad as { mod: Record<string, unknown> }).mod;
    expect(Object.keys(root)).not.toContain("createRpcBalanceReader");
    expect(root.createRpcBalanceReader).toBeUndefined();
    expect(root.nativeToken).toBeUndefined();
    // Guards against passing vacuously: the dependency-free half is on the root.
    expect(root.createBalanceService).toBeTypeOf("function");
    expect(root.formatTokenAmount).toBeTypeOf("function");
  });

  it("matches the intent documented in src/index.ts", () => {
    const indexSource = readFileSync(resolve(repoRoot, "src/index.ts"), "utf8");
    expect(indexSource).toContain("balances-rpc is intentionally NOT re-exported here");
    expect(indexSource).toMatch(/export \* from "\.\/balances";/);
  });
});
