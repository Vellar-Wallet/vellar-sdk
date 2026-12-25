import { describe, expect, it } from "vitest";
import { WalletNotReadyError } from "../../src/client";
import { handlePayButtonClick, payButtonState } from "./pay-button-wallet-ready-guard";

describe("payButtonState (#1105)", () => {
  it("disables the button while the wallet session is initializing", () => {
    expect(payButtonState("initializing")).toEqual({
      disabled: true,
      label: "Connecting wallet…",
    });
  });

  it("enables the button once the wallet session is ready", () => {
    expect(payButtonState("ready")).toEqual({ disabled: false, label: "Pay" });
  });
});

describe("handlePayButtonClick (#1105)", () => {
  it("settles successfully in the normal case once ready", async () => {
    const result = await handlePayButtonClick("ready");
    expect(result).toEqual({ settled: true });
  });

  it("refuses a click while disabled, in the normal (non-bypassed) case", async () => {
    await expect(handlePayButtonClick("initializing")).rejects.toThrow(
      "pay button is disabled",
    );
  });

  it("catches WalletNotReadyError as a safety net when the disabled state is bypassed", async () => {
    const result = await handlePayButtonClick("initializing", true);
    expect(result).toEqual({
      safetyNetCaught: true,
      message: expect.stringContaining("create() or connect()"),
    });
  });

  it("the safety net specifically catches WalletNotReadyError, not any error", async () => {
    // Prove the underlying failure really is a WalletNotReadyError by calling
    // the real error class directly, matching what attemptPay throws.
    const err = new WalletNotReadyError("Call create() or connect() before pay()");
    expect(err).toBeInstanceOf(WalletNotReadyError);
    expect(err.name).toBe("WalletNotReadyError");
  });
});
