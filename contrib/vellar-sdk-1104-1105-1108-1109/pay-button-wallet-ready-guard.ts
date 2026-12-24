// Example: a simple UI state machine that disables a pay button until the
// wallet session is ready, catching `WalletNotReadyError` (src/client.ts) as a
// safety net for any race condition that slips past the disabled-state logic.
//
// Run with: npx tsx pay-button-wallet-ready-guard.ts

import { WalletNotReadyError } from "../../src/client";

export type WalletSessionState = "initializing" | "ready";

export interface PayButtonState {
  disabled: boolean;
  label: string;
}

/** The pay button's disabled/label state, derived purely from session state —
 * this is the normal-case guard; it never lets a click through while not ready. */
export function payButtonState(sessionState: WalletSessionState): PayButtonState {
  return sessionState === "ready"
    ? { disabled: false, label: "Pay" }
    : { disabled: true, label: "Connecting wallet…" };
}

/** A minimal pay-attempt function standing in for `wallet.pay(...)`: throws
 * `WalletNotReadyError` when called before the session is ready, exactly like
 * the real `createVellarWallet().pay()` does. */
async function attemptPay(sessionState: WalletSessionState): Promise<{ settled: true }> {
  if (sessionState !== "ready") {
    throw new WalletNotReadyError("Call create() or connect() before pay()");
  }
  return { settled: true };
}

/** Simulates a button click: the UI layer should already prevent this when
 * `disabled` is true, but `WalletNotReadyError` is still caught here as a
 * safety net for any race condition (e.g. a stale disabled-state render) that
 * slips a click through before re-render catches up. */
export async function handlePayButtonClick(
  sessionState: WalletSessionState,
  bypassDisabledCheck = false,
): Promise<{ settled: true } | { safetyNetCaught: true; message: string }> {
  const state = payButtonState(sessionState);
  if (state.disabled && !bypassDisabledCheck) {
    // Normal case: the UI already prevents this click.
    throw new Error("pay button is disabled; this click should not have been possible");
  }
  try {
    return await attemptPay(sessionState);
  } catch (err) {
    if (err instanceof WalletNotReadyError) {
      return { safetyNetCaught: true, message: err.message };
    }
    throw err;
  }
}

async function main() {
  console.log("Normal case — session initializing, button disabled:");
  console.log(payButtonState("initializing"));

  console.log("\nNormal case — session ready, button enabled:");
  console.log(payButtonState("ready"));

  console.log("\nNormal case — clicking while ready settles successfully:");
  console.log(await handlePayButtonClick("ready"));

  console.log(
    "\nSafety-net case — a click bypasses the disabled state while still initializing:",
  );
  console.log(await handlePayButtonClick("initializing", /* bypassDisabledCheck */ true));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
