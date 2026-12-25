import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BATCH_ERRORS } from "./batch-errors";
import {
  KNOWN_UNDOCUMENTED,
  LIVE_PAGE,
  PROPOSED_PAGE,
  checkErrorDocs,
  declaredForCheck,
  documentedErrors,
  errorCodesPagePath,
  exportedErrorClasses,
  formatProblems,
  repoRoot,
  scanSourceTree,
} from "./error-docs-check";

describe("every exported typed error is documented in error-codes.md (#1085)", () => {
  it("src and the pending batch errors all have an entry", () => {
    const page = readFileSync(errorCodesPagePath(), "utf8");
    const problems = checkErrorDocs(declaredForCheck(), documentedErrors(page));
    expect(problems, formatProblems(problems)).toEqual([]);
  });

  it("no batch error is allowed onto the frozen allowlist", () => {
    for (const e of BATCH_ERRORS) expect(KNOWN_UNDOCUMENTED).not.toContain(e.name);
  });

  it("the batch errors pending in contrib are part of what CI checks", () => {
    const names = declaredForCheck().map((d) => d.name);
    expect(names).toContain("AuthEntryExpiredError");
    expect(names).toContain("UnsupportedCredentialTypeError");
  });

  it("the proposed page only adds to the live page, so the patch cannot drop content", () => {
    const live = readFileSync(LIVE_PAGE, "utf8").split(/\r?\n/);
    const proposed = readFileSync(PROPOSED_PAGE, "utf8").split(/\r?\n/);
    let i = 0;
    for (const line of proposed) if (line === live[i]) i++;
    expect(i).toBe(live.length);
  });

  it("the scan sees real src errors, including subclasses of other errors", () => {
    const names = scanSourceTree(path.join(repoRoot, "src")).map((d) => d.name);
    expect(names).toEqual(expect.arrayContaining(["X402NotConfiguredError", "SettlementSubmissionFailedError"]));
    expect(names.some((n) => !n.endsWith("Error"))).toBe(false);
  });
});

describe("exportedErrorClasses", () => {
  it("finds exported Error subclasses and skips everything else", () => {
    const src = [
      "export class AError extends Error {}",
      "export abstract class BaseTypedError extends Error {}",
      "export class BError extends AError {}",
      "class PrivateError extends Error {}",
      "export class Store extends Map {}",
      "  export class IndentedError extends Error {}",
      "export class CError extends errors.BaseError {}",
    ].join("\n");
    expect(exportedErrorClasses("src/x.ts", src).map((d) => d.name)).toEqual(["AError", "BError", "CError"]);
  });
});

describe("documentedErrors", () => {
  it("counts table first cells and headings, not prose mentions", () => {
    const md = [
      "| Error | When |",
      "| --- | --- |",
      "| `TableError` | thrown when `OtherCellError` happens |",
      "### `HeadingError` (config)",
      "Prose mentioning `ProseError` is not an entry.",
    ].join("\n");
    expect([...documentedErrors(md)].sort()).toEqual(["HeadingError", "TableError"]);
  });

  it("handles CRLF pages", () => {
    expect(documentedErrors("| `CrlfError` | x |\r\n").has("CrlfError")).toBe(true);
  });
});

describe("checkErrorDocs failure modes", () => {
  const declared = [
    { name: "NewError", file: "src/new.ts" },
    { name: "OldError", file: "src/old.ts" },
  ];

  it("flags a new class with no entry", () => {
    expect(checkErrorDocs(declared, new Set(["OldError"]), [])).toEqual([
      { kind: "undocumented", name: "NewError", detail: "exported from src/new.ts but has no entry in error-codes.md" },
    ]);
  });

  it("accepts an allowlisted pre-batch gap", () => {
    expect(checkErrorDocs(declared, new Set(["NewError"]), ["OldError"])).toEqual([]);
  });

  it("flags an allowlist entry that has since been documented", () => {
    expect(checkErrorDocs(declared, new Set(["NewError", "OldError"]), ["OldError"]).map((p) => p.kind)).toEqual([
      "allowlist-stale",
    ]);
  });

  it("flags an allowlist entry whose class no longer exists", () => {
    expect(checkErrorDocs(declared, new Set(["NewError", "OldError"]), ["GoneError"]).map((p) => p.kind)).toEqual([
      "allowlist-not-declared",
    ]);
  });

  it("reports a class declared in two files once", () => {
    const twice = [...declared, { name: "NewError", file: "src/other.ts" }];
    expect(checkErrorDocs(twice, new Set(["OldError"]), []).length).toBe(1);
  });

  it("formats problems one per line for the CI log", () => {
    const out = formatProblems(checkErrorDocs(declared, new Set(), []));
    expect(out.split("\n")).toHaveLength(2);
    expect(out).toContain("undocumented: NewError");
  });
});
