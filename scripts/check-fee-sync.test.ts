// Tests for the fees.md / src/x402-budget-attributes.ts sync checker (#866).
// Exercises the real markdown parser against both the actual fees.md (must
// pass, since checkSync() against that same file is what CI runs) and
// hand-built fixture strings that pin the parsing rules against drift and
// against the specific failure modes checkSync() exists to catch.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkSync, extractMeasuredRanges, extractSuggestedCeilings, root } from "./check-fee-sync.mjs";

const FEES_MD = readFileSync(join(root, "website/content/docs/reference/fees.md"), "utf8").replace(/\r\n/g, "\n");

describe("checkSync against the real fees.md (#866)", () => {
  it("reports no mismatches against the current committed fees.md and SDK constants", async () => {
    const mismatches = await checkSync();
    expect(mismatches).toEqual([]);
  });
});

describe("extractMeasuredRanges", () => {
  it("parses a range cell (\"X to Y stroops\") and a single-value cell separately", () => {
    const ranges = extractMeasuredRanges(FEES_MD);
    expect(ranges["exact-classic"]).toEqual({ low: 23_059n, high: 28_711n });
    expect(ranges["exact-policy-governed"]).toEqual({ low: 85_999n, high: 85_999n });
    expect(ranges["upto-smart-account"]).toEqual({ low: 39_949n, high: 39_949n });
  });

  it("throws on an unrecognised row label instead of silently skipping it", () => {
    const md = `
## Real measured fee_charged values

filler paragraph.

| Payment type | fee_charged | XLM equivalent |
| --- | --- | --- |
| some brand new payment type | 1,000 stroops | about 0.0001 XLM |

###
`;
    expect(() => extractMeasuredRanges(md)).toThrow(/row this script doesn't recognise/);
  });

  it("throws when the section heading is missing instead of returning an empty object", () => {
    expect(() => extractMeasuredRanges("# Nothing relevant here\n")).toThrow(
      /could not find the "Real measured fee_charged values" section/,
    );
  });
});

describe("extractSuggestedCeilings", () => {
  it("parses every row of the suggested-ceiling table, including the first", () => {
    // Regression guard: an earlier version of this parser accidentally
    // dropped the FIRST real row, mistaking it for the "| --- | --- | --- |"
    // markdown separator row (which this table's pattern never actually
    // matches, since the separator has no digits — unlike
    // extractMeasuredRanges's pattern, which does match it and must drop it
    // explicitly).
    const ceilings = extractSuggestedCeilings(FEES_MD);
    expect(ceilings["exact-classic"]).toBe(57_422n);
    expect(ceilings["exact-policy-governed"]).toBe(171_998n);
    expect(ceilings["upto-smart-account"]).toBe(79_898n);
  });

  it("throws when the table is missing instead of returning an empty object", () => {
    expect(() => extractSuggestedCeilings("# Nothing relevant here\n")).toThrow(
      /could not find the "Suggested MAX_TX_FEE_STROOPS" table/,
    );
  });
});
