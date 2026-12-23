// #1092: the shared fixture library covers every documented error condition on
// x402.md, buyers/spend-controls.md and advanced.md, and the page contract
// tests draw from it instead of authoring their own mocks.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { crossReference, extractConditions, readDocPage } from "./doc-conditions";
import {
  DOC_PAGES,
  X402_ERROR_FIXTURES,
  fixtureById,
  fixturesFor,
} from "./fixtures/x402-error-fixtures";
import { checkRun, runFixture } from "./harness";

vi.mock("../../src/x402-types", async (orig) => (await import("./catalog-shim")).shimX402Types(orig));

afterEach(() => vi.restoreAllMocks());

const here = path.dirname(fileURLToPath(import.meta.url));
const documented = DOC_PAGES.flatMap((p) => extractConditions(p, readDocPage(p)));

describe("fixture library coverage", () => {
  it("every documented error condition on the three pages has a fixture", () => {
    expect(crossReference(documented, X402_ERROR_FIXTURES).uncovered).toEqual([]);
  });

  it("no fixture claims a condition the docs do not document", () => {
    expect(crossReference(documented, X402_ERROR_FIXTURES).unknown).toEqual([]);
  });

  it("every page has fixtures, and each fixture only covers conditions on its own page", () => {
    for (const page of DOC_PAGES) expect(fixturesFor(page).length, page).toBeGreaterThan(0);
    for (const f of X402_ERROR_FIXTURES) {
      for (const key of f.covers) expect(key.startsWith(`${f.page}::`), `${f.id} -> ${key}`).toBe(true);
    }
  });

  it("fixture ids are unique and resolvable", () => {
    const ids = X402_ERROR_FIXTURES.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(fixtureById(id).id).toBe(id);
    expect(() => fixtureById("no/such-fixture")).toThrow(/no fixture/);
  });

  it("a fixture that must refuse before retrying defines no reachable facilitator call", () => {
    for (const f of X402_ERROR_FIXTURES) {
      if ("error" in f.expect && !f.expect.signed) expect(f.expect.requests, f.id).toBeLessThanOrEqual(1);
    }
  });
});

describe("every fixture holds against the real SDK path", () => {
  it.each(X402_ERROR_FIXTURES.map((f) => [f.id, f] as const))("%s", async (_id, fixture) => {
    expect(checkRun(fixture, await runFixture(fixture))).toEqual([]);
  });

  it("checkRun reports a mismatch instead of passing a wrong error", async () => {
    const fixture = fixtureById("guard/max-amount-exceeded");
    const wrong = await runFixture(fixtureById("guard/disallowed-asset"));
    expect(checkRun(fixture, wrong).join("\n")).toMatch(/expected MaxAmountExceededError, got DisallowedAssetError/);
  });
});

describe("page contract tests use the shared library", () => {
  for (const file of ["x402-contract.test.ts", "spend-controls-contract.test.ts"]) {
    it(`${file} builds no mocks of its own`, () => {
      const src = readFileSync(path.join(here, file), "utf8");
      expect(src).toMatch(/from "\.\/fixtures\/x402-error-fixtures"/);
      expect(src).not.toMatch(/new Response\(|response402\(|requirements\(/);
    });
  }
});

describe("extractConditions (unit)", () => {
  it("reads error identifiers, facilitator codes and Error-table rows", () => {
    const md = [
      "Throws `FooError` when it breaks; the facilitator says `invalid_exact_bar`.",
      "",
      "| Error | Cause |",
      "|---|---|",
      "| `FooError` | broke |",
      "| Burst over the cap | window reset |",
      "",
      "| Option | Meaning |",
      "|---|---|",
      "| NotACondition | ignored |",
    ].join("\n");
    expect(extractConditions("p.md", md)).toEqual([
      "p.md::Burst over the cap",
      "p.md::FooError",
      "p.md::invalid_exact_bar",
    ]);
  });

  it("fails loudly when a listed prose section disappears from its page", () => {
    expect(() => extractConditions("x402.md", "# x402\n\nno expiry section here")).toThrow(
      /Auth entry expiration/,
    );
  });

  it("crossReference reports both directions", () => {
    expect(crossReference(["p::A", "p::B"], [{ covers: ["p::A", "p::C"] }])).toEqual({
      uncovered: ["p::B"],
      unknown: ["p::C"],
    });
  });
});
