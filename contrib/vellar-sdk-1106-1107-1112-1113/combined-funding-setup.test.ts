import { afterEach, describe, expect, it, vi } from "vitest";
import { Account } from "@stellar/stellar-sdk";
import { setUpDemoSellerFunding, type FundingDeps } from "./combined-funding-setup";

describe("setUpDemoSellerFunding (#1112)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("funds via Friendbot (step 1) then acquires USDC via a path payment (step 2)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ account_id: "GFUNDED" }), { status: 200 })),
    );

    const deps: FundingDeps = {
      horizon: {
        loadAccount: vi.fn(async (id: string) => new Account(id, "100")),
        submitTransaction: vi.fn().mockResolvedValue({ hash: "fake-usdc-acquisition-hash" }),
      },
    };

    const result = await setUpDemoSellerFunding(deps);

    expect(fetch).toHaveBeenCalledTimes(1); // Friendbot
    expect(deps.horizon.loadAccount).toHaveBeenCalledWith(result.publicKey);
    expect(deps.horizon.submitTransaction).toHaveBeenCalledTimes(1);
    expect(result.usdcAcquisitionTx).toBe("fake-usdc-acquisition-hash");
  });

  it("propagates a Friendbot failure before ever attempting the USDC step", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: "rate limited" }), { status: 429 })),
    );
    const loadAccount = vi.fn();
    const deps: FundingDeps = {
      horizon: { loadAccount, submitTransaction: vi.fn() },
    };

    await expect(setUpDemoSellerFunding(deps)).rejects.toThrow("rate limited");
    expect(loadAccount).not.toHaveBeenCalled();
  });

  it("propagates a USDC path-payment submission failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ account_id: "GFUNDED" }), { status: 200 })),
    );
    const deps: FundingDeps = {
      horizon: {
        loadAccount: vi.fn(async (id: string) => new Account(id, "100")),
        submitTransaction: vi.fn().mockRejectedValue(new Error("tx failed: op_underfunded")),
      },
    };

    await expect(setUpDemoSellerFunding(deps)).rejects.toThrow("op_underfunded");
  });
});
