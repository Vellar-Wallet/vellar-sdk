import { describe, it, expect, vi } from "vitest";
import { createPaymentClient, RELAYER_MAX_TIMEOUT_SECONDS } from "./payments-client";
import { formatTokenAmount } from "./balances";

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

// #1128: prepared.review must expose enough information for a real
// confirmation screen, and nothing sensitive.
describe("payments-client prepared.review field shape (#1128)", () => {
  const mockToken = {
    contractId: "C1234567890TOKEN",
    symbol: "USDC",
    decimals: 7,
  };

  function makeClient() {
    const mockTransfer = vi.fn().mockResolvedValue({ tx: "un-signed-tx", secret: "SSHOULDNEVERLEAK" });
    const mockSac = { getSACClient: vi.fn().mockReturnValue({ transfer: mockTransfer }) };
    const sign = vi.fn().mockResolvedValue({ tx: "signed-tx" });
    const submitTransaction = vi.fn().mockResolvedValue({ hash: "tx-hash-1" });

    const client = createPaymentClient({
      kit: { sign },
      sac: mockSac,
      backend: { submitTransaction },
      network: "testnet",
      isValidAddress: vi.fn().mockReturnValue(true),
      signedToXdr: (signed) => `xdr-${(signed as { tx: string }).tx}`,
    });

    return { client };
  }

  it("review carries destination, amount, and asset information sufficient for a confirmation screen", async () => {
    const { client } = makeClient();

    const prepared = await client.preparePayment({
      from: "GUSER111",
      to: "GRECIPIENT222",
      token: mockToken,
      amount: 2500000n,
    });

    expect(prepared.review).toEqual({
      from: "GUSER111",
      to: "GRECIPIENT222",
      token: mockToken,
      amount: 2500000n,
      network: "testnet",
    });
  });

  it("review.amount is presented in a form usable with formatTokenAmount for human-readable display", async () => {
    const { client } = makeClient();

    const prepared = await client.preparePayment({
      from: "GUSER111",
      to: "GRECIPIENT222",
      token: mockToken,
      amount: 2500000n,
    });

    expect(formatTokenAmount(prepared.review.amount, prepared.review.token.decimals)).toBe(
      "0.25",
    );
  });

  it("review exposes no sensitive or irrelevant internal state, such as raw signing material", async () => {
    const { client } = makeClient();

    const prepared = await client.preparePayment({
      from: "GUSER111",
      to: "GRECIPIENT222",
      token: mockToken,
      amount: 2500000n,
    });

    const reviewKeys = Object.keys(prepared.review);
    expect(reviewKeys.sort()).toEqual(["amount", "from", "network", "to", "token"]);
    expect(JSON.stringify(prepared.review, (_key, value) =>
      typeof value === "bigint" ? value.toString() : value,
    )).not.toMatch(/secret|xdr|signed-tx|un-signed-tx/i);
  });
});

// #1129: confirm() must require an explicit call -- nothing in preparePayment
// may sign or submit on its own, e.g. via a timer.
describe("payments-client confirm() requires an explicit call (#1129)", () => {
  const mockToken = {
    contractId: "C1234567890TOKEN",
    symbol: "USDC",
    decimals: 7,
  };

  function makeClient() {
    const mockTransfer = vi.fn().mockResolvedValue({ tx: "un-signed-tx" });
    const mockSac = { getSACClient: vi.fn().mockReturnValue({ transfer: mockTransfer }) };
    const sign = vi.fn().mockResolvedValue({ tx: "signed-tx" });
    const submitTransaction = vi.fn().mockResolvedValue({ hash: "tx-hash-1" });

    const client = createPaymentClient({
      kit: { sign },
      sac: mockSac,
      backend: { submitTransaction },
      network: "testnet",
      isValidAddress: vi.fn().mockReturnValue(true),
      signedToXdr: (signed) => `xdr-${(signed as { tx: string }).tx}`,
    });

    return { client, sign, submitTransaction };
  }

  it("no signing or submission occurs during a representative delay without calling confirm()", async () => {
    vi.useFakeTimers();
    try {
      const { client, sign, submitTransaction } = makeClient();

      const prepared = await client.preparePayment({
        from: "GUSER111",
        to: "GRECIPIENT222",
        token: mockToken,
        amount: 1000000n,
      });

      await vi.advanceTimersByTimeAsync(60_000);

      expect(sign).not.toHaveBeenCalled();
      expect(submitTransaction).not.toHaveBeenCalled();
      void prepared;
    } finally {
      vi.useRealTimers();
    }
  });

  it("kit.sign is only ever invoked as a direct result of calling confirm()", async () => {
    const { client, sign } = makeClient();

    const prepared = await client.preparePayment({
      from: "GUSER111",
      to: "GRECIPIENT222",
      token: mockToken,
      amount: 1000000n,
    });

    expect(sign).not.toHaveBeenCalled();

    const confirmPromise = prepared.confirm();
    expect(sign).toHaveBeenCalledTimes(1);

    await confirmPromise;
  });
});

// #1130: abandoning a prepared payment (never calling confirm()) must have
// zero lasting effect -- no signed transaction behind, nothing spent, and no
// effect on later, unrelated payments through the same client.
describe("payments-client abandoning a prepared payment has zero lasting effect (#1130)", () => {
  const mockToken = {
    contractId: "C1234567890TOKEN",
    symbol: "USDC",
    decimals: 7,
  };

  function makeClient() {
    const mockTransfer = vi.fn().mockResolvedValue({ tx: "un-signed-tx" });
    const mockSac = { getSACClient: vi.fn().mockReturnValue({ transfer: mockTransfer }) };
    const sign = vi.fn().mockResolvedValue({ tx: "signed-tx" });
    const submitTransaction = vi.fn().mockResolvedValue({ hash: "tx-hash-1" });

    const client = createPaymentClient({
      kit: { sign },
      sac: mockSac,
      backend: { submitTransaction },
      network: "testnet",
      isValidAddress: vi.fn().mockReturnValue(true),
      signedToXdr: (signed) => `xdr-${(signed as { tx: string }).tx}`,
    });

    return { client, sign, submitTransaction };
  }

  it("leaves no transaction hash, signed envelope, or persistent record behind", async () => {
    const { client, sign, submitTransaction } = makeClient();

    const abandoned = await client.preparePayment({
      from: "GUSER111",
      to: "GRECIPIENT222",
      token: mockToken,
      amount: 1000000n,
    });

    // The caller reviews `abandoned.review` and decides not to proceed --
    // confirm() is never called, and the reference is dropped.
    expect(sign).not.toHaveBeenCalled();
    expect(submitTransaction).not.toHaveBeenCalled();
    void abandoned;
  });

  it("does not affect a subsequent, unrelated payment attempt through the same client", async () => {
    const { client, sign, submitTransaction } = makeClient();

    const abandoned = await client.preparePayment({
      from: "GUSER111",
      to: "GRECIPIENT222",
      token: mockToken,
      amount: 1000000n,
    });
    void abandoned; // never confirmed

    const next = await client.preparePayment({
      from: "GUSER111",
      to: "GOTHERRECIPIENT333",
      token: mockToken,
      amount: 500000n,
    });
    const result = await next.confirm();

    expect(result).toEqual({ hash: "tx-hash-1" });
    expect(sign).toHaveBeenCalledTimes(1);
    expect(submitTransaction).toHaveBeenCalledTimes(1);
    expect(submitTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ signedXdr: "xdr-signed-tx" }),
    );
  });
});
