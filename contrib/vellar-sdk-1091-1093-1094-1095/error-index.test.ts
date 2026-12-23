import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "./doc-conditions";
import {
  checkIndex,
  declaredErrors,
  formatProblems,
  indexPagePath,
  isFamilyFile,
  parseIndex,
  scanFamily,
  SOURCE_URL_PREFIX,
} from "./error-index";

const srcDir = path.join(repoRoot, "src");
const fixtureSrcDir = path.join(__dirname, "fixtures/unindexed-src");
const page = readFileSync(indexPagePath(), "utf8");
const entries = parseIndex(page);
const declared = scanFamily(srcDir);

describe("#1094 x402 and agent-key error index page", () => {
  it("indexes every family error class with a layer, condition, and source link", () => {
    expect(formatProblems(checkIndex(declared, entries))).toBe("");
  });

  it("finds the family in src", () => {
    const names = new Set(declared.map((d) => d.name));
    for (const name of ["X402NotConfiguredError", "MaxAmountExceededError", "PaymentRejectedError", "AgentsNotConfiguredError", "SettlementTransactionFailedError"]) {
      expect(names.has(name), name).toBe(true);
    }
  });

  it("uses each of the three layers", () => {
    expect(new Set(entries.map((e) => e.layer))).toEqual(new Set(["client", "facilitator", "on-chain"]));
  });

  it("is cross-linked from x402.md, agent-keys.md and spend-controls.md, and registered in the docs nav", () => {
    const patch = readFileSync(path.join(__dirname, "proposed/website-docs.patch"), "utf8");
    for (const file of [
      "website/content/docs/x402.md",
      "website/content/docs/agent-tooling/agent-keys.md",
      "website/content/docs/buyers/spend-controls.md",
    ]) {
      const hunk = patch.split("diff --git ").find((d) => d.startsWith(`a/${file} `));
      expect(hunk, file).toBeDefined();
      expect(hunk!).toMatch(/^\+.*reference\/x402-agent-key-errors\.md/m);
    }
    expect(patch).toMatch(/^\+.*slug: "reference\/x402-agent-key-errors"/m);
  });

  it("the page added by the docs patch is identical to the proposed copy", () => {
    const patch = readFileSync(path.join(__dirname, "proposed/website-docs.patch"), "utf8");
    const hunk = patch.split("diff --git ").find((d) => d.includes("b/website/content/docs/reference/x402-agent-key-errors.md"))!;
    const added = hunk
      .split("\n")
      .filter((l) => l.startsWith("+") && !l.startsWith("+++"))
      .map((l) => l.slice(1));
    const proposed = readFileSync(path.join(__dirname, "proposed/x402-agent-key-errors.md"), "utf8");
    expect(added.join("\n")).toBe(proposed.replace(/\n$/, ""));
  });
});

describe("#1095 drift check catches an unindexed new error class", () => {
  it("reports the deliberately unindexed fixture class", () => {
    const problems = checkIndex([...declared, ...scanFamily(fixtureSrcDir)], entries);
    expect(problems).toEqual([
      {
        kind: "unindexed",
        name: "X402SpendWindowExpiredError",
        detail: "declared in src/x402-spend-window.ts but has no index entry",
      },
    ]);
  });

  it("ignores files outside the family", () => {
    expect(scanFamily(fixtureSrcDir).map((d) => d.name)).toEqual(["X402SpendWindowExpiredError"]);
    expect(isFamilyFile("x402-client.ts")).toBe(true);
    expect(isFamilyFile("agents-facade.ts")).toBe(true);
    expect(isFamilyFile("x402-client.test.ts")).toBe(false);
    expect(isFamilyFile("client.ts")).toBe(false);
  });
});

describe("checkIndex failure modes", () => {
  const url = (f: string) => `${SOURCE_URL_PREFIX}${f}`;
  const row = (name: string, layer: string, condition: string, ...files: string[]) =>
    `| \`${name}\` | ${layer} | ${condition} | ${files.map((f) => `[${f}](${url(f)})`).join(", ")} |`;
  const md = (...rows: string[]) => ["| Error | Layer | Triggering condition | Source |", "| --- | --- | --- | --- |", ...rows].join("\n");
  const src = [{ name: "FooError", file: "x402-a.ts" }];
  const kinds = (m: string, d = src) => checkIndex(d, parseIndex(m)).map((p) => p.kind);

  it("passes a complete index", () => {
    expect(kinds(md(row("FooError", "client", "when foo", "x402-a.ts")))).toEqual([]);
  });

  it("flags a stale entry for a removed class", () => {
    expect(kinds(md(row("FooError", "client", "c", "x402-a.ts"), row("GoneError", "client", "c", "x402-a.ts")))).toEqual([
      "bad-source",
      "stale",
    ]);
  });

  it("flags an unknown layer", () => {
    expect(kinds(md(row("FooError", "server", "c", "x402-a.ts")))).toEqual(["bad-layer"]);
  });

  it("flags an empty condition", () => {
    expect(kinds(md(row("FooError", "client", "", "x402-a.ts")))).toEqual(["no-condition"]);
  });

  it("flags a source link to the wrong file", () => {
    expect(kinds(md(row("FooError", "client", "c", "x402-b.ts")))).toEqual(["bad-source", "missing-source"]);
  });

  it("flags a second declaration the entry does not link", () => {
    const twice = [...src, { name: "FooError", file: "x402-b.ts" }];
    expect(kinds(md(row("FooError", "client", "c", "x402-a.ts")), twice)).toEqual(["missing-source"]);
  });

  it("flags a duplicate row", () => {
    const r = row("FooError", "client", "c", "x402-a.ts");
    expect(kinds(md(r, r))).toEqual(["duplicate"]);
  });

  it("treats a page with no index table as indexing nothing", () => {
    expect(kinds("# empty")).toEqual(["unindexed"]);
  });

  it("parses class declarations, including subclasses and non-exported ones", () => {
    const source = [
      "export class AError extends Error {}",
      "export class BError extends AError {}",
      "class CError extends Error {}",
      "export class NotAnErrorClass {}",
    ].join("\n");
    expect(declaredErrors("x402-a.ts", source).map((d) => d.name)).toEqual(["AError", "BError", "CError"]);
  });
});
