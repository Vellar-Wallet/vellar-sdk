// #1082: the payer's documented minimum vellar-sdk, its declared dependency
// range, and its real imports must agree.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { X402_MINIMUM_VELLAR_SDK_VERSION } from "../../packages/mcp-x402-payer/src/version-guard";
import published from "./fixtures/published-vellar-sdk-exports.json";
import {
  assertDeclaredRange,
  checkDeclaredRange,
  compareVersions,
  documentedMinimum,
  effectiveMinimumFromPublished,
  MCP_PAYER_MINIMUM_VELLAR_SDK_VERSION,
  rangeLowerBound,
  scanPayerSdkImports,
  SDK_X402_MINIMUM_VELLAR_SDK_VERSION,
  SdkRangeInconsistentError,
  type PublishedExports,
} from "./payer-sdk-version";

const ROOT = join(__dirname, "../..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

const docPage = read("contrib/vellar-sdk-1080-1081-1082-1084/proposed/VELLAR-SDK-VERSION.md");
const payerPkg = JSON.parse(read("packages/mcp-x402-payer/package.json")) as {
  dependencies?: Record<string, string>;
};
const payerPatch = read("contrib/vellar-sdk-1080-1081-1082-1084/proposed/mcp-x402-payer.patch");
const fixture = published as PublishedExports;
const PATCH_ADDED_ROOT_IMPORTS = ["VellarError"];

/** The range package.json will declare: the real one once the patch is applied, the patch's until then. */
function effectiveDeclaredRange(): string | undefined {
  const real = payerPkg.dependencies?.["vellar-sdk"];
  if (checkDeclaredRange(real, MCP_PAYER_MINIMUM_VELLAR_SDK_VERSION).ok) return real;
  return /^\+\s+"vellar-sdk": "([^"]+)"/m.exec(payerPatch)?.[1];
}

describe("the payer's documented minimum, declared range and imports agree", () => {
  it("the doc page states the same minimum as the constant", () => {
    expect(documentedMinimum(docPage)).toBe(MCP_PAYER_MINIMUM_VELLAR_SDK_VERSION);
  });

  it("the declared vellar-sdk range does not admit anything below the documented minimum", () => {
    expect(() => assertDeclaredRange(effectiveDeclaredRange(), documentedMinimum(docPage)!)).not.toThrow();
  });

  it("finding on dev: the current ^0.6.1 admits 0.6.1 and 0.6.2, which lack vellar-sdk/log-level", () => {
    const real = payerPkg.dependencies?.["vellar-sdk"];
    if (checkDeclaredRange(real, MCP_PAYER_MINIMUM_VELLAR_SDK_VERSION).ok) return; // patch applied
    expect(real).toBe("^0.6.1");
    expect(payerPatch).toMatch(/^-\s+"vellar-sdk": "\^0\.6\.1",$/m);
    expect(payerPatch).toMatch(/^\+\s+"vellar-sdk": "\^0\.6\.3",$/m);
  });

  it("the fixture records exactly what the payer imports from vellar-sdk today", () => {
    const scanned = scanPayerSdkImports(join(ROOT, "packages/mcp-x402-payer/src"));
    // proposed/src-vellar-error.patch adds this import; it ships with the same unpublished release.
    scanned["."] = scanned["."]!.filter((s) => !PATCH_ADDED_ROOT_IMPORTS.includes(s));
    const required = Object.fromEntries(
      Object.entries(fixture.required).map(([k, v]) => [k, [...v].sort()]),
    );
    // A new import changes the minimum. Re-record the fixture (see README) when this fails.
    expect(scanned).toEqual(required);
  });

  it("no published release satisfies the payer, so the minimum is above the newest one", () => {
    expect(effectiveMinimumFromPublished(fixture)).toBeUndefined();
    const newest = Object.keys(fixture.versions).sort(compareVersions).at(-1)!;
    expect(newest).toBe("0.6.2");
    expect(compareVersions(MCP_PAYER_MINIMUM_VELLAR_SDK_VERSION, newest)).toBe(1);
  });

  it("the doc page's 'first published in' table matches the fixture", () => {
    const firstWith = (subpath: string) =>
      Object.keys(fixture.versions)
        .sort(compareVersions)
        .find((v) => {
          const present = fixture.versions[v]!.present[subpath];
          return present != null && fixture.required[subpath]!.every((s) => present.includes(s));
        });
    expect(firstWith("./x402-guards")).toBe("0.6.0");
    expect(firstWith("./x402-untrusted")).toBe("0.6.0");
    expect(firstWith(".")).toBe("0.6.0");
    expect(firstWith("./log-level")).toBeUndefined();
    expect(docPage).toMatch(/`vellar-sdk\/x402-guards` \|[^|]+\| 0\.6\.0 \|/);
    expect(docPage).toMatch(/`vellar-sdk\/log-level` \|[^|]+\| not yet published/);
  });

  it("the monorepo's own vellar-sdk exports every subpath the payer needs", () => {
    const root = JSON.parse(read("package.json")) as { exports: Record<string, unknown> };
    for (const subpath of Object.keys(fixture.required)) expect(root.exports).toHaveProperty([subpath]);
  });
});

describe("cross-link to the SDK-level 0.4.0 x402 minimum", () => {
  it("x402.md still documents 0.4.0, and the payer's version guard enforces the same floor", () => {
    expect(read("website/content/docs/x402.md")).toContain("≥ 0.4.0");
    expect(X402_MINIMUM_VELLAR_SDK_VERSION).toBe(SDK_X402_MINIMUM_VELLAR_SDK_VERSION);
  });

  it("the doc page links x402.md, states 0.4.0, and explains why the payer's minimum is higher", () => {
    expect(docPage).toContain("](../../website/content/docs/x402.md)");
    expect(docPage).toContain("**0.4.0**");
    expect(compareVersions(MCP_PAYER_MINIMUM_VELLAR_SDK_VERSION, SDK_X402_MINIMUM_VELLAR_SDK_VERSION)).toBe(1);
  });

  it("the patched README stops claiming 0.4.0 is enough and links the doc page", () => {
    expect(payerPatch).toMatch(/^-\*\*≥ 0\.4\.0\*\* — the documented minimum for x402 features\./m);
    expect(payerPatch).toContain("+[VELLAR-SDK-VERSION.md](VELLAR-SDK-VERSION.md)");
  });
});

describe("rangeLowerBound", () => {
  it.each([
    ["0.6.3", "0.6.3"],
    ["^0.6.3", "0.6.3"],
    ["~0.6.3", "0.6.3"],
    [">=0.6.3", "0.6.3"],
    [">=0.6.3 <0.7.0", "0.6.3"],
    ["  ^1.2.3  ", "1.2.3"],
  ])("%s -> %s", (range, bound) => expect(rangeLowerBound(range)).toBe(bound));

  it.each(["*", "latest", "x", "0.6", "^0.6", ">0.6.3", "^0.6.1 || ^0.7.0", "workspace:*", "file:../..", "", "<1.0.0"])(
    "%j has no readable lower bound",
    (range) => expect(rangeLowerBound(range)).toBeUndefined(),
  );
});

describe("checkDeclaredRange / assertDeclaredRange", () => {
  it("happy path: a range starting at the minimum, or above it, is consistent", () => {
    expect(checkDeclaredRange("^0.6.3", "0.6.3")).toEqual({ ok: true, lowerBound: "0.6.3" });
    expect(checkDeclaredRange("^0.7.0", "0.6.3").ok).toBe(true);
  });

  it("a range admitting an older release is inconsistent and names both versions", () => {
    const r = checkDeclaredRange("^0.6.1", "0.6.3");
    expect(r).toMatchObject({ ok: false, lowerBound: "0.6.1" });
    expect(r.problem).toContain("admits 0.6.1, below the documented minimum 0.6.3");
  });

  it("an unbounded or unreadable range is inconsistent, never assumed fine", () => {
    expect(checkDeclaredRange("*", "0.6.3").ok).toBe(false);
    expect(checkDeclaredRange("workspace:*", "0.6.3").ok).toBe(false);
  });

  it("a missing dependency is inconsistent", () => {
    expect(checkDeclaredRange(undefined, "0.6.3")).toMatchObject({ ok: false });
  });

  it("assertDeclaredRange throws a typed, coded error", () => {
    const err = (() => {
      try {
        assertDeclaredRange("^0.6.1", "0.6.3");
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(SdkRangeInconsistentError);
    expect(err).toMatchObject({
      code: "CONFIG_PAYER_SDK_RANGE_INCONSISTENT",
      declaredRange: "^0.6.1",
      documentedMinimum: "0.6.3",
    });
  });
});

describe("documentedMinimum", () => {
  it("reads the stated minimum", () => {
    expect(documentedMinimum("# t\n\nMinimum `vellar-sdk`: **1.2.3**\n")).toBe("1.2.3");
  });

  it("returns undefined when the page does not state one in the expected form", () => {
    expect(documentedMinimum("Requires vellar-sdk ≥ 0.4.0.")).toBeUndefined();
    expect(documentedMinimum("Minimum `vellar-sdk`: 0.6.3")).toBeUndefined();
  });
});

describe("scanPayerSdkImports", () => {
  it("captures type-only and aliased imports by their exported name", () => {
    const scanned = scanPayerSdkImports(join(ROOT, "packages/mcp-x402-payer/src"));
    expect(scanned["./x402-guards"]).toContain("PaymentRequired");
    expect(scanned["./x402-untrusted"]).toContain("renderUntrusted");
    expect(scanned["./log-level"]).toEqual(["shouldLog"]);
  });
});
