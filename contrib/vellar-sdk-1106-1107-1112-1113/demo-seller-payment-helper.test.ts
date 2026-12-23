import { describe, expect, it } from "vitest";
import type { X402Settlement } from "../../src/x402-types";
import { payDemoSeller } from "./demo-seller-payment-helper";

describe("payDemoSeller (#1113)", () => {
  it("returns a settlement matching the standard { transaction, payer, asset, amount, network } shape", async () => {
    const settlement = await payDemoSeller(
      { submitPayment: async () => ({ transactionHash: "tx-123" }) },
      "CBUYER",
      5_000_000n,
    );

    // Assert the exact key set, so the helper cannot silently add or drop a
    // field relative to X402Settlement.
    expect(Object.keys(settlement).sort()).toEqual(
      ["amount", "asset", "network", "payer", "transaction"].sort(),
    );
  });

  it("does not wrap or transform the chain transaction hash", async () => {
    const settlement = await payDemoSeller(
      { submitPayment: async () => ({ transactionHash: "exact-hash-passthrough" }) },
      "CBUYER",
      1n,
    );

    expect(settlement.transaction).toBe("exact-hash-passthrough");
  });

  it("passes the payer and amount through unchanged", async () => {
    const settlement = await payDemoSeller(
      { submitPayment: async () => ({ transactionHash: "tx" }) },
      "CBUYER_SPECIFIC_ADDRESS",
      42_000_000n,
    );

    expect(settlement.payer).toBe("CBUYER_SPECIFIC_ADDRESS");
    expect(settlement.amount).toBe(42_000_000n);
  });

  it("is directly assignable to X402Settlement (compile-time shape check)", async () => {
    const settlement: X402Settlement = await payDemoSeller(
      { submitPayment: async () => ({ transactionHash: "tx" }) },
      "CBUYER",
      1n,
    );
    expect(settlement.network).toBe("testnet");
  });

  it("propagates a submission failure rather than returning a partial settlement", async () => {
    await expect(
      payDemoSeller(
        {
          submitPayment: async () => {
            throw new Error("tx failed: insufficient balance");
          },
        },
        "CBUYER",
        1n,
      ),
    ).rejects.toThrow("insufficient balance");
  });
});
