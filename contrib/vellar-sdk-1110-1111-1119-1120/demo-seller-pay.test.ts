// Unit tests for payDemoSeller (#1110) using a mocked X402Client — no network.
// Guard-inheritance coverage for #1119 lives here too: payDemoSeller adds no
// guard logic of its own, so these tests prove maxAmount/allowedAssets
// rejections surface unchanged from the real X402Client.fetch contract.

import { describe, expect, it, vi } from "vitest";
import {
  DisallowedAssetError,
  MaxAmountExceededError,
} from "../../src/x402-types";
import { DEMO_SELLER_URL, payDemoSeller, type WalletWithX402 } from "./demo-seller-pay.js";

function fakeWallet(fetchImpl: WalletWithX402["x402"]["fetch"]): WalletWithX402 {
  return {
    x402: {
      fetch: fetchImpl,
      createPayment: vi.fn(),
    },
  };
}

describe("payDemoSeller (#1110)", () => {
  it("fetches the documented demo-seller URL by default", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ response: new Response("ok"), paid: true });
    const wallet = fakeWallet(fetchImpl);

    await payDemoSeller(wallet, { maxAmount: 1_000_000n });

    expect(fetchImpl).toHaveBeenCalledWith(DEMO_SELLER_URL, { maxAmount: 1_000_000n });
  });

  it("appends query params and forwards allowedAssets", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ response: new Response("ok"), paid: true });
    const wallet = fakeWallet(fetchImpl);

    await payDemoSeller(wallet, {
      maxAmount: 1_000_000n,
      allowedAssets: ["CUSDC..."],
      query: { topic: "perseverance" },
    });

    expect(fetchImpl).toHaveBeenCalledWith(
      `${DEMO_SELLER_URL}?topic=perseverance`,
      { maxAmount: 1_000_000n, allowedAssets: ["CUSDC..."] },
    );
  });

  it("propagates MaxAmountExceededError from the underlying client unchanged (#1119)", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new MaxAmountExceededError(5_000_000n, 1n, "CUSDC..."));
    const wallet = fakeWallet(fetchImpl);

    await expect(payDemoSeller(wallet, { maxAmount: 1n })).rejects.toBeInstanceOf(
      MaxAmountExceededError,
    );
  });

  it("propagates DisallowedAssetError from the underlying client unchanged (#1119)", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValue(new DisallowedAssetError("CUSDCREQUIRED", ["CSOMETHINGELSE"]));
    const wallet = fakeWallet(fetchImpl);

    await expect(
      payDemoSeller(wallet, { maxAmount: 1_000_000n, allowedAssets: ["CSOMETHINGELSE"] }),
    ).rejects.toBeInstanceOf(DisallowedAssetError);
  });

  it("never calls fetch a second time after a guard rejection (no retry-around-the-guard)", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new MaxAmountExceededError(5_000_000n, 1n, "CUSDC..."));
    const wallet = fakeWallet(fetchImpl);

    await expect(payDemoSeller(wallet, { maxAmount: 1n })).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
