// Pins the dev bug catalog-shim.ts works around, against the UNshimmed source.
// When this test fails, src/ has been fixed: delete catalog-shim.ts, the
// vi.mock lines in the contract tests, and this file.

import { describe, expect, it } from "vitest";
import { assertCatalogEntryVerifiable } from "../../src/x402-client";
import { CatalogEntryUnverifiableError, classifyCatalogEntryUrl } from "../../src/x402-types";

describe("KNOWN BUG: assertCatalogEntryVerifiable rejects every url", () => {
  const verifiable = "https://api.example.com/paid";

  it("classifyCatalogEntryUrl itself says the url is verifiable", () => {
    expect(classifyCatalogEntryUrl(verifiable)).toEqual({ verifiable: true });
  });

  it("but assertCatalogEntryVerifiable still throws for it (remove catalog-shim.ts once this fails)", () => {
    expect(() => assertCatalogEntryVerifiable(verifiable)).toThrow(CatalogEntryUnverifiableError);
    expect(() => assertCatalogEntryVerifiable(verifiable)).toThrow(/\[object Object\]/);
  });
});
