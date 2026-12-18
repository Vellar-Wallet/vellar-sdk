// Bundle-size verification for the root vellar-sdk export (issue #1019).
// Asserts a minimal consumer of the root export never transitively pulls in
// the vellar-sdk/rpc subpath — in particular no createRpcBalanceReader
// implementation — and stays within the documented expected ceiling.

import { describe, expect, it } from "vitest";
import {
  RPC_BALANCE_READER_MARKER,
  RPC_SUBPATH_MODULES,
  ROOT_EXPORT_BUNDLE_CEILING_BYTES,
  bundleConsumer,
  checkRootExportBundle,
  measureVariant,
} from "./bundle-consumer";

const BROKEN_IMPORT_ENTRY = "contrib/vellar-sdk-1019-1023-1024-1025/fixtures/consumer-broken-import.ts";

describe("root export bundle check (#1019)", () => {
  it("bundles a minimal root-export consumer with no rpc subpath code", () => {
    const bundle = measureVariant("root-export-alone");
    expect(bundle.rpcModules).toEqual([]);
    expect(bundle.sdkText).not.toContain(RPC_BALANCE_READER_MARKER);
    for (const module of RPC_SUBPATH_MODULES) {
      expect(bundle.sdkFiles).not.toContain(module);
    }
  });

  it("keeps the root consumer's measured size within the documented ceiling", () => {
    const check = checkRootExportBundle();
    expect(check.violations).toEqual([]);
    expect(check.ok).toBe(true);
    expect(check.measuredBytes).toBeGreaterThan(0);
    expect(check.measuredBytes).toBeLessThanOrEqual(ROOT_EXPORT_BUNDLE_CEILING_BYTES);
    expect(check.ceilingBytes).toBe(ROOT_EXPORT_BUNDLE_CEILING_BYTES);
  });

  it("flags rpc subpath code when a consumer actually imports vellar-sdk/rpc", () => {
    const bundle = measureVariant("root-plus-rpc");
    expect(bundle.rpcModules).toEqual([...RPC_SUBPATH_MODULES].sort());
    expect(bundle.sdkText).toContain(RPC_BALANCE_READER_MARKER);

    const check = checkRootExportBundle({ entry: bundle.entry });
    expect(check.ok).toBe(false);
    expect(check.violations.some((v) => v.includes("src/balances-rpc.ts"))).toBe(true);
    expect(check.violations.some((v) => v.includes(RPC_BALANCE_READER_MARKER))).toBe(true);
  });

  it("fails when the measured bundle exceeds its ceiling", () => {
    const check = checkRootExportBundle({ ceilingBytes: 1024 });
    expect(check.ok).toBe(false);
    expect(check.measuredBytes).toBeGreaterThan(1024);
    expect(check.violations.some((v) => v.includes("exceeds documented ceiling"))).toBe(true);
  });

  it("records unresolved specifiers instead of crashing", () => {
    const bundle = bundleConsumer(BROKEN_IMPORT_ENTRY);
    expect(bundle.unresolved).toContain("./does-not-exist");
    expect(bundle.rpcModules).toEqual([]);
  });
});
