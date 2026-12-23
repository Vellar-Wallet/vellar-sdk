// Issue #1018: importing only vellar-sdk/balances must not drag in
// @stellar/stellar-sdk, and the resulting bundle must stay within a documented
// ceiling. Verified against real esbuild output, not the export list.

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BALANCES_BUNDLE_CEILING_BYTES,
  BALANCES_ONLY_ENTRY,
  RPC_READER_ENTRY,
  builtBalancesPath,
  bundleConsumer,
  checkBalancesBundle,
} from "./balances-bundle";

describe("vellar-sdk/balances bundle (#1018)", () => {
  it("contains no stellar-sdk module code", async () => {
    const bundle = await bundleConsumer(BALANCES_ONLY_ENTRY);
    expect(bundle.stellarSdkInputs).toEqual([]);
    expect(bundle.dependencyInputs).toEqual([]);
    expect(bundle.code).not.toMatch(/stellar-sdk|stellar-base/);
  });

  it("bundles only balances.ts and the consumer entry", async () => {
    const bundle = await bundleConsumer(BALANCES_ONLY_ENTRY);
    expect(bundle.inputs).toEqual([BALANCES_ONLY_ENTRY, "src/balances.ts"].sort());
  });

  it("keeps the whole balances surface in the bundle", async () => {
    const { code } = await bundleConsumer(BALANCES_ONLY_ENTRY);
    // The namespace re-export retains every export, so the size check covers
    // the full subpath and not just what a consumer happens to call.
    for (const name of ["createBalanceService", "fetchBalancesBatch", "formatTokenAmount", "BatchBalanceSizeError"]) {
      expect(code, `export ${name} missing from bundle`).toContain(name);
    }
  });

  it("stays within the documented ceiling", async () => {
    const check = await checkBalancesBundle();
    expect(check.violations).toEqual([]);
    expect(check.ok).toBe(true);
    expect(check.measuredBytes).toBeGreaterThan(0);
    expect(check.measuredBytes).toBeLessThanOrEqual(BALANCES_BUNDLE_CEILING_BYTES);
    expect(check.ceilingBytes).toBe(BALANCES_BUNDLE_CEILING_BYTES);
  });

  describe("failure modes the check must catch", () => {
    it("detects stellar-sdk when a consumer imports the rpc reader (positive control)", async () => {
      const check = await checkBalancesBundle({ entry: RPC_READER_ENTRY });
      expect(check.bundle.stellarSdkInputs.length).toBeGreaterThan(50);
      expect(check.ok).toBe(false);
      expect(check.violations.some((v) => v.startsWith("stellar-sdk code present in bundle"))).toBe(true);
      expect(check.violations.some((v) => v.includes("exceeds documented ceiling"))).toBe(true);
    });

    it("fails when the bundle exceeds its ceiling", async () => {
      const check = await checkBalancesBundle({ ceilingBytes: 64 });
      expect(check.ok).toBe(false);
      expect(check.violations).toEqual([
        `bundle size ${check.measuredBytes} bytes exceeds documented ceiling 64 bytes`,
      ]);
    });

    it("flags a non-stellar dependency creeping into balances", async () => {
      // A throwaway repo whose balances.ts imports zustand: the check must
      // name the dependency even though it is not stellar-sdk.
      const root = mkdtempSync(path.join(tmpdir(), "vellar-bundle-"));
      try {
        mkdirSync(path.join(root, "src"));
        mkdirSync(path.join(root, "node_modules", "left-pad"), { recursive: true });
        writeFileSync(path.join(root, "node_modules", "left-pad", "index.js"), "export const pad = (s) => s;\n");
        writeFileSync(path.join(root, "src", "balances.ts"), 'import { pad } from "left-pad";\nexport const f = (s: string) => pad(s);\n');
        writeFileSync(path.join(root, "entry.ts"), 'export * from "vellar-sdk/balances";\n');
        const check = await checkBalancesBundle({ repoRoot: root, entry: "entry.ts" });
        expect(check.ok).toBe(false);
        expect(check.violations).toEqual(["unexpected dependency in bundle: node_modules/left-pad/index.js"]);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  });

  // Runs after `npm run build` (CI builds after tests, so this is skipped on a
  // fresh `npm test`). Verifies the same guarantee on the SHIPPED dist file,
  // which is what consumers actually install.
  const dist = builtBalancesPath();
  it.skipIf(dist === undefined)("holds for the built dist/balances.js", async () => {
    const check = await checkBalancesBundle({ useDist: true });
    expect(check.violations).toEqual([]);
  });
});
