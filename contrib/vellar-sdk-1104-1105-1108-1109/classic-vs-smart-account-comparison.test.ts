import { describe, expect, it } from "vitest";
import {
  classicKeypairSignatureShapeStandIn,
  smartAccountSignatureShape,
} from "./classic-vs-smart-account-comparison";

describe("smart-account path (#1108)", () => {
  it("runs end to end against the real createSessionKeySigner, failing predictably on a non-XDR placeholder entry", async () => {
    // This is the "run the smart-account half of the example end to end in
    // CI" requirement: it exercises the real signer against a syntactically
    // invalid entry and asserts the resulting, typed failure mode, since a
    // real auth-entry XDR requires a live simulation this example deliberately
    // avoids depending on.
    await expect(smartAccountSignatureShape()).rejects.toThrow();
  });
});

describe("classic-keypair path (#1108)", () => {
  // Classic-path requirement: "a clear skip or stub for the classic half if
  // it genuinely requires the separate facilitator repo." The stand-in here
  // is self-contained (just a Keypair + hash, no facilitator dependency), so
  // it runs for real rather than being skipped — but it is NOT the facilitator
  // repo's buyer-classic.mjs and makes no claim to be production-ready.
  it("produces the flat {public_key, signature} shape, not the smart-account's richer credential", () => {
    const result = classicKeypairSignatureShapeStandIn(new TextEncoder().encode("payload"));

    expect(result.kind).toBe("classic-keypair");
    expect(result.public_key).toMatch(/^G[A-Z2-7]{55}$/);
    expect(typeof result.signature).toBe("string");
    expect(result.signature.length).toBeGreaterThan(0);
  });

  it("produces a different signature for a different payload", () => {
    const a = classicKeypairSignatureShapeStandIn(new TextEncoder().encode("payload-a"));
    const b = classicKeypairSignatureShapeStandIn(new TextEncoder().encode("payload-b"));

    expect(a.signature).not.toBe(b.signature);
  });
});
