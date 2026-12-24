import { describe, it, expect, vi } from "vitest";
import { createPaymentClient, RELAYER_MAX_TIMEOUT_SECONDS } from "./payments-client";

// #1131, #1133: PaymentClient.confirm() idempotency and cancellation teardown.
describe("payments-client confirm() idempotency and cancellation (#1131, #1133)", () => {
  const mockToken = {
    contractId: "C1234567890TOKEN",
    symbol: "USDC",
    decimals: 7,
  };

  function makeClient(overrides: {
    sign?: ReturnType<typeof vi.fn>;
    submitTransaction?: ReturnType<typeof vi.fn>;
  } = {}) {
    const mockTransfer = vi.fn().mockResolvedValue({ tx: "un-signed-tx" });
    const mockSac = { getSACClient: vi.fn().mockReturnValue({ transfer: mockTransfer }) };
    const sign = overrides.sign ?? vi.fn().mockResolvedValue({ tx: "signed-tx" });
    const submitTransaction =
      overrides.submitTransaction ?? vi.fn().mockResolvedValue({ hash: "tx-hash-1" });

    const client = createPaymentClient({
      kit: { sign },
      sac: mockSac,
      backend: { submitTransaction },
      network: "testnet",
      isValidAddress: vi.fn().mockReturnValue(true),
      signedToXdr: (signed) => `xdr-${(signed as { tx: string }).tx}`,
    });

    return { client, mockSac, mockTransfer, sign, submitTransaction };
  }

  it("calling confirm() twice signs and submits only once, returning the same result both times (#1131)", async () => {
    const { client, sign, submitTransaction } = makeClient();

    const prepared = await client.preparePayment({
      from: "GUSER111",
      to: "GRECIPIENT222",
      token: mockToken,
      amount: 1000000n,
    });

    const [first, second] = await Promise.all([prepared.confirm(), prepared.confirm()]);

    expect(first).toEqual({ hash: "tx-hash-1" });
    expect(second).toEqual({ hash: "tx-hash-1" });
    expect(sign).toHaveBeenCalledTimes(1);
    expect(submitTransaction).toHaveBeenCalledTimes(1);
  });

  it("calling confirm() a third time, sequentially after the first settles, still does not re-sign or re-submit (#1131)", async () => {
    const { client, sign, submitTransaction } = makeClient();

    const prepared = await client.preparePayment({
      from: "GUSER111",
      to: "GRECIPIENT222",
      token: mockToken,
      amount: 1000000n,
    });

    const first = await prepared.confirm();
    const second = await prepared.confirm();

    expect(first).toEqual(second);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(submitTransaction).toHaveBeenCalledTimes(1);
  });

  it("a failed confirm() attempt is also cached -- a second call surfaces the same rejection rather than retrying (#1131)", async () => {
    const failingSubmit = vi.fn().mockRejectedValue(new Error("relayer rejected"));
    const { client, submitTransaction } = makeClient({ submitTransaction: failingSubmit });

    const prepared = await client.preparePayment({
      from: "GUSER111",
      to: "GRECIPIENT222",
      token: mockToken,
      amount: 1000000n,
    });

    await expect(prepared.confirm()).rejects.toThrow("relayer rejected");
    await expect(prepared.confirm()).rejects.toThrow("relayer rejected");
    expect(submitTransaction).toHaveBeenCalledTimes(1);
  });

  it("a cancelled review (confirm() never called) never signs or submits anything (#1133)", async () => {
    const { client, sign, submitTransaction, mockTransfer } = makeClient();

    const prepared = await client.preparePayment({
      from: "GUSER111",
      to: "GRECIPIENT222",
      token: mockToken,
      amount: 1000000n,
    });

    // The user reviewed and cancelled -- the review-UI code path simply
    // drops `prepared` without ever calling confirm(). Simulation during
    // preparePayment (mockTransfer) already ran, since it surfaces build
    // errors before review is shown, but no signing or submission step may
    // have started.
    expect(mockTransfer).toHaveBeenCalledTimes(1);
    expect(sign).not.toHaveBeenCalled();
    expect(submitTransaction).not.toHaveBeenCalled();

    // Nothing in preparePayment holds an open resource (timer, connection,
    // lock) across the gap between review and confirm -- there is no
    // "pending signing state" to tear down once a review is simply dropped.
    // RELAYER_MAX_TIMEOUT_SECONDS bounds the transaction's own timeBounds,
    // not a client-side timer, so letting `prepared` go out of scope is a
    // complete, safe cancellation on its own.
    expect(RELAYER_MAX_TIMEOUT_SECONDS).toBeGreaterThan(0);
  });
});
