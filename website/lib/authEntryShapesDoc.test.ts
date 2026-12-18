import { describe, expect, it } from "vitest";
import { readDocSource } from "./docs";
import { DOC_PAGES, getDocPage } from "./docs-registry";

const SLUG = "architecture/auth-entry-shapes";

describe("#1043 — auth-entry signature shapes doc", () => {
  const source = readDocSource(SLUG);

  it("is registered in docs navigation under Architecture", () => {
    const page = getDocPage(SLUG);
    expect(page).toBeDefined();
    expect(page?.tab).toBe("architecture");
    expect(page?.section).toBe("Architecture");
    expect(DOC_PAGES.filter((p) => p.slug === SLUG)).toHaveLength(1);
  });

  it("explains V1 credentials in the context of Soroban authorization entries", () => {
    expect(source).toContain("sorobanCredentialsAddress");
    expect(source).toContain("buildAuthorizationEntryPreimage");
    expect(source).toContain("x402-signer.ts");
    expect(source).toContain("V1");
    expect(source).toContain("CAP-0071-02");
  });

  it("contrasts the classic-keypair shape from the facilitator's buyer-classic.mjs", () => {
    expect(source).toContain("buyer-classic.mjs");
    expect(source).toContain("createEd25519Signer");
    expect(source).toContain("Stellar account signature");
    expect(source).toContain('Symbol("public_key")');
  });

  it("gives a concrete structural comparison of the two auth entry shapes", () => {
    // Smart-account side: the Vec[Map[SignerKey → Signature]] listing.
    expect(source).toContain("Vec[Map[SignerKey → Signature]]");
    expect(source).toContain('Symbol("Ed25519")');
    expect(source).toContain('Symbol("Secp256r1")');
    expect(source).toContain('Symbol("Policy")');
    // Classic side: the flat account-signature listing.
    expect(source).toContain('Symbol("signature")');
  });

  it("is cross-linked from the settlement path page", () => {
    expect(readDocSource("architecture/settlement-path")).toContain("./auth-entry-shapes.md");
  });
});
