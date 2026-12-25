import { describe, expect, it, vi } from "vitest";
import type { SmartAccountX402Signer } from "../../src/x402-types";
import { RotatingSigner } from "./agent-key-rotation-mid-loop";

const ADDRESS = "CWALLET0000000000000000000000000000000000000000000000";

function makeSigner(label: string): SmartAccountX402Signer & { signAuthEntry: ReturnType<typeof vi.fn> } {
  return {
    address: ADDRESS,
    signAuthEntry: vi.fn().mockResolvedValue(`signed-by-${label}`),
  };
}

describe("RotatingSigner (#1101)", () => {
  it("delegates to the initially configured signer", async () => {
    const a = makeSigner("A");
    const signer = new RotatingSigner(a);

    const result = await signer.signAuthEntry("entry", {
      networkPassphrase: "Test SDF Network ; September 2015",
      expirationLedger: 1,
    });

    expect(result).toBe("signed-by-A");
    expect(a.signAuthEntry).toHaveBeenCalledTimes(1);
  });

  it("delegates to the new signer after rotate(), not the old one", async () => {
    const a = makeSigner("A");
    const b = makeSigner("B");
    const signer = new RotatingSigner(a);

    signer.rotate(b);
    const result = await signer.signAuthEntry("entry", {
      networkPassphrase: "Test SDF Network ; September 2015",
      expirationLedger: 1,
    });

    expect(result).toBe("signed-by-B");
    expect(a.signAuthEntry).not.toHaveBeenCalled();
    expect(b.signAuthEntry).toHaveBeenCalledTimes(1);
  });

  it("a payment loop settles every iteration across a mid-loop rotation", async () => {
    const a = makeSigner("A");
    const b = makeSigner("B");
    const signer = new RotatingSigner(a);

    const results: string[] = [];
    for (let i = 0; i < 6; i++) {
      if (i === 3) signer.rotate(b);
      results.push(
        await signer.signAuthEntry(`entry-${i}`, {
          networkPassphrase: "Test SDF Network ; September 2015",
          expirationLedger: i,
        }),
      );
    }

    expect(results).toEqual([
      "signed-by-A",
      "signed-by-A",
      "signed-by-A",
      "signed-by-B",
      "signed-by-B",
      "signed-by-B",
    ]);
  });

  it("rejects rotating to a signer for a different smart-account address", () => {
    const a = makeSigner("A");
    const wrongAddress = makeSigner("B");
    wrongAddress.address = "CDIFFERENT000000000000000000000000000000000000000000";
    const signer = new RotatingSigner(a);

    expect(() => signer.rotate(wrongAddress)).toThrow(/same smart-account address/);
  });

  it("exposes the active signer's address", () => {
    const signer = new RotatingSigner(makeSigner("A"));
    expect(signer.address).toBe(ADDRESS);
  });
});
