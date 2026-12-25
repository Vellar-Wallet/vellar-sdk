import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BATCH_ERRORS, type BatchErrorEntry } from "./batch-errors";
import { errorCodesPagePath } from "./error-docs-check";
import {
  BEGIN_MARKER,
  END_MARKER,
  generatePage,
  introspect,
  renderBatchSection,
  replaceGeneratedSection,
} from "./error-codes-generator";

const NEW_IN_BATCH = [
  "X402NotConfiguredError",
  "MaxAmountExceededError",
  "AuthEntryExpiredError",
  "UnsupportedCredentialTypeError",
  "X402SdkVersionError",
];

function entry(over: Partial<BatchErrorEntry>): BatchErrorEntry {
  return { ...BATCH_ERRORS.find((e) => e.name === "AuthEntryExpiredError")!, ...over };
}

describe("batch error-codes generator (#1086)", () => {
  if (process.env.VELLAR_WRITE_ERROR_CODES === "1") {
    it("rewrites the page", () => {
      const file = errorCodesPagePath();
      writeFileSync(file, generatePage(readFileSync(file, "utf8")));
    });
  }

  it("the committed page matches fresh generator output", () => {
    const page = readFileSync(errorCodesPagePath(), "utf8");
    expect(generatePage(page)).toBe(page);
  });

  it("output names every error class added in this batch", () => {
    const section = renderBatchSection(introspect());
    for (const name of NEW_IN_BATCH) expect(section).toContain(`| \`${name}\` |`);
    expect(BATCH_ERRORS.map((e) => e.name).sort()).toEqual([...NEW_IN_BATCH].sort());
  });

  it("reads the shared base type's code field for every new class", () => {
    const rows = introspect();
    for (const name of ["AuthEntryExpiredError", "UnsupportedCredentialTypeError"]) {
      expect(rows.find((r) => r.name === name)).toMatchObject({ codeSource: "instance" });
    }
  });

  it("falls back to the registry code only for classes without the base type", () => {
    const legacy = BATCH_ERRORS.find((e) => e.name === "X402NotConfiguredError")!;
    const [row] = introspect([
      { ...legacy, make: () => Object.assign(new Error("x"), { name: "X402NotConfiguredError" }) },
    ]);
    expect(row).toMatchObject({
      code: "X402_NOT_CONFIGURED",
      codeSource: "registry",
    });
  });

  it("lists pinned errors before the rest", () => {
    const section = renderBatchSection(introspect());
    expect(section.indexOf("UnsupportedCredentialTypeError")).toBeLessThan(section.indexOf("X402SdkVersionError"));
  });

  it("escapes pipes so a description cannot break the table", () => {
    const [row] = introspect([entry({ when: "a | b" })]);
    expect(renderBatchSection([row!])).toContain("a \\| b");
  });

  it("refuses a renamed class", () => {
    expect(() => introspect([entry({ name: "AuthEntryStaleError" })])).toThrow(/now reports name/);
  });

  it("refuses a documented code that differs from the instance code", () => {
    expect(() => introspect([entry({ code: "X402_SOMETHING_ELSE" })])).toThrow(/differs from documented/);
  });

  it("refuses an error with no code anywhere", () => {
    class LooseError extends Error {
      constructor() {
        super("loose");
        this.name = "LooseError";
      }
    }
    expect(() => introspect([entry({ name: "LooseError", make: () => new LooseError() })])).toThrow(/no code/);
  });

  it("refuses a new batch class that does not extend the shared base type", () => {
    class Unbased extends Error {
      readonly code = "X402_AUTH_ENTRY_EXPIRED";
      constructor() {
        super("unbased");
        this.name = "AuthEntryExpiredError";
      }
    }
    expect(() => introspect([entry({ make: () => new Unbased() })])).toThrow(/shared base type/);
  });

  it("refuses a duplicate registry entry", () => {
    expect(() => introspect([entry({}), entry({})])).toThrow(/listed twice/);
  });

  it("replaces only the marked block and keeps the prose", () => {
    const page = `intro\n${BEGIN_MARKER}\nstale\n${END_MARKER}\noutro\n`;
    expect(replaceGeneratedSection(page, "NEW")).toBe("intro\nNEW\noutro\n");
  });

  it("fails on missing, reversed or repeated markers", () => {
    expect(() => replaceGeneratedSection("no markers", "x")).toThrow(/no batch-errors markers/);
    expect(() => replaceGeneratedSection(`${END_MARKER}\n${BEGIN_MARKER}`, "x")).toThrow(/before BEGIN/);
    expect(() => replaceGeneratedSection(`${BEGIN_MARKER}${BEGIN_MARKER}${END_MARKER}`, "x")).toThrow(/twice/);
  });
});
