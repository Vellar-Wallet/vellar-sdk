import { describe, expect, it } from "vitest";
import {
  crossReference,
  extractAllConditions,
  extractConditions,
  formatReport,
} from "./doc-conditions";
import { DOC_PAGES, ERROR_SCENARIOS } from "./fixtures/error-scenarios";

describe("#1093 fixture coverage of documented error conditions", () => {
  const conditions = extractAllConditions(DOC_PAGES);

  it("finds error conditions on every tracked page", () => {
    for (const page of DOC_PAGES) {
      expect(conditions.some((c) => c.page === page), page).toBe(true);
    }
  });

  it("every documented condition has a fixture and every fixture key is documented", () => {
    const report = crossReference(conditions, ERROR_SCENARIOS);
    expect(formatReport(report)).toBe("");
  });

  it("scenario ids are unique", () => {
    const ids = ERROR_SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("extractConditions", () => {
  const page = [
    "Calls throw `FooError` when misconfigured.",
    "",
    "| Error | Cause | Fix |",
    "|---|---|---|",
    "| `BarError` | bar | fix |",
    "| `BazError` with policy reason | baz | fix |",
    "| Up to 2x cap | window | none |",
    "",
    "| Control | Where |",
    "|---|---|",
    "| `maxAmount` | client |",
    "",
    "```ts",
    "import { QuxError } from \"vellar-sdk\";",
    "```",
  ].join("\n");

  it("reads Error-table rows, prose mentions and code mentions", () => {
    expect(extractConditions("p.md", page).map((c) => c.label).sort()).toEqual(
      ["BarError", "BazError", "BazError with policy reason", "FooError", "QuxError", "Up to 2x cap"].sort(),
    );
  });

  it("ignores tables whose first header is not Error", () => {
    expect(extractConditions("p.md", page).some((c) => c.label === "maxAmount")).toBe(false);
  });

  it("collapses a bare-identifier row and a mention of the same error", () => {
    const md = "Throws `BarError`.\n\n| Error | When |\n| --- | --- |\n| `BarError` | x |\n";
    expect(extractConditions("p.md", md)).toHaveLength(1);
  });

  it("handles CRLF pages", () => {
    const md = "| Error | When |\r\n| --- | --- |\r\n| `BarError` | x |\r\n";
    expect(extractConditions("p.md", md).map((c) => c.key)).toEqual(["p.md::BarError"]);
  });
});

describe("crossReference failure modes", () => {
  const conditions = extractConditions(
    "p.md",
    "| Error | When |\n| --- | --- |\n| `BarError` | x |\n| `NewError` | y |\n",
  );

  it("flags a newly documented condition with no fixture", () => {
    const report = crossReference(conditions, [{ covers: ["p.md::BarError"] }]);
    expect(report.uncovered.map((c) => c.key)).toEqual(["p.md::NewError"]);
    expect(formatReport(report)).toContain('no fixture covers documented condition "p.md::NewError"');
  });

  it("flags a fixture key the docs no longer document", () => {
    const report = crossReference(conditions, [
      { covers: ["p.md::BarError", "p.md::NewError", "p.md::RemovedError"] },
    ]);
    expect(report.uncovered).toEqual([]);
    expect(report.unknown).toEqual(["p.md::RemovedError"]);
  });

  it("passes when coverage is exact", () => {
    const report = crossReference(conditions, [{ covers: ["p.md::BarError"] }, { covers: ["p.md::NewError"] }]);
    expect(formatReport(report)).toBe("");
  });
});
