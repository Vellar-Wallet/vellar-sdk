// KNOWN dev BUG this shim works around (pinned by known-src-bugs.test.ts):
//
// src/x402-client.ts assertCatalogEntryVerifiable() treats the return value of
// classifyCatalogEntryUrl() as `CatalogEntryUnverifiableReason | undefined`,
// but src/x402-types.ts returns `{ verifiable: true } | { verifiable: false, reason }`.
// The object is always truthy, so wallet.x402.fetch throws
// CatalogEntryUnverifiableError("... ([object Object])") for EVERY url, before
// any request is made. Nothing else on the fetch path can be reached.
//
// The contract tests apply this shim with
//   vi.mock("../../src/x402-types", async (orig) => (await import("./catalog-shim")).shimX402Types(orig));
// It adapts that one function to the contract its caller expects and leaves
// every other export of x402-types untouched. Delete it, and the vi.mock lines,
// once src/ is fixed: known-src-bugs.test.ts fails at that point to say so.

type X402Types = typeof import("../../src/x402-types");

export async function shimX402Types(importOriginal: () => Promise<unknown>): Promise<X402Types> {
  const original = (await importOriginal()) as X402Types;
  return {
    ...original,
    classifyCatalogEntryUrl: ((url: string) => {
      const result = original.classifyCatalogEntryUrl(url);
      return result.verifiable ? undefined : result.reason;
    }) as unknown as X402Types["classifyCatalogEntryUrl"],
  };
}
