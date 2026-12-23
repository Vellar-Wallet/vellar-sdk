import { describe, expect, it, vi } from "vitest";
import { Account, Keypair } from "@stellar/stellar-sdk";
import {
  acquireTestnetUsdc,
  FriendbotFundingError,
  UsdcAcquisitionError,
} from "./usdc-acquisition.js";

function fakeHorizon(opts: { loadAccountFails?: boolean; submitFails?: boolean } = {}) {
  const keypair = Keypair.random();
  return {
    loadAccount: vi.fn(async (publicKey: string) => {
      if (opts.loadAccountFails) throw new Error("rpc unavailable");
      return new Account(publicKey, "0");
    }),
    submitTransaction: vi.fn(async () => {
      if (opts.submitFails) throw new Error("tx submission failed");
      return { hash: "abc123", successful: true } as never;
    }),
    _keypair: keypair,
  };
}

describe("acquireTestnetUsdc (#1111)", () => {
  it("chains Friendbot funding then USDC acquisition and reports the outcome", async () => {
    const horizon = fakeHorizon();
    const fundWithFriendbot = vi.fn().mockResolvedValue(undefined);

    const result = await acquireTestnetUsdc({ horizon, fundWithFriendbot });

    expect(fundWithFriendbot).toHaveBeenCalledWith(result.keypair.publicKey());
    expect(horizon.loadAccount).toHaveBeenCalledWith(result.keypair.publicKey());
    expect(horizon.submitTransaction).toHaveBeenCalledTimes(1);
    expect(result.usdcTx).toMatchObject({ hash: "abc123" });
  });

  it("throws FriendbotFundingError and never attempts the USDC step when funding fails", async () => {
    const horizon = fakeHorizon();
    const fundWithFriendbot = vi.fn().mockRejectedValue(new Error("rate limited"));

    await expect(acquireTestnetUsdc({ horizon, fundWithFriendbot })).rejects.toBeInstanceOf(
      FriendbotFundingError,
    );
    expect(horizon.loadAccount).not.toHaveBeenCalled();
    expect(horizon.submitTransaction).not.toHaveBeenCalled();
  });

  it("throws UsdcAcquisitionError (distinct from FriendbotFundingError) when the trustline/payment step fails", async () => {
    const horizon = fakeHorizon({ submitFails: true });
    const fundWithFriendbot = vi.fn().mockResolvedValue(undefined);

    await expect(acquireTestnetUsdc({ horizon, fundWithFriendbot })).rejects.toBeInstanceOf(
      UsdcAcquisitionError,
    );
    expect(fundWithFriendbot).toHaveBeenCalledTimes(1);
  });

  it("distinguishes the two failure modes by error class, not just message", async () => {
    const fundingFailure = fakeHorizon();
    await expect(
      acquireTestnetUsdc({
        horizon: fundingFailure,
        fundWithFriendbot: vi.fn().mockRejectedValue(new Error("x")),
      }),
    ).rejects.not.toBeInstanceOf(UsdcAcquisitionError);

    const usdcFailure = fakeHorizon({ submitFails: true });
    await expect(
      acquireTestnetUsdc({
        horizon: usdcFailure,
        fundWithFriendbot: vi.fn().mockResolvedValue(undefined),
      }),
    ).rejects.not.toBeInstanceOf(FriendbotFundingError);
  });

  it("respects a caller-supplied keypair instead of always generating one", async () => {
    const horizon = fakeHorizon();
    const fixedKeypair = Keypair.random();

    const result = await acquireTestnetUsdc(
      { horizon, fundWithFriendbot: vi.fn().mockResolvedValue(undefined) },
      { keypair: fixedKeypair },
    );

    expect(result.keypair.publicKey()).toBe(fixedKeypair.publicKey());
  });
});
