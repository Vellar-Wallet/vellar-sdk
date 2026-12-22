/**
 * #1091: the advanced.md slice of the error-code contract tests. x402.md and
 * buyers/spend-controls.md have their own (#1089, #1090); this one replays
 * every building-block error condition against the lower-level code paths
 * advanced.md exports: createPasskeyKitConnector, createPaymentClient,
 * createSessionStore, and the createVellarWallet facade that composes them.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { WalletNotReadyError } from "../../src/client";
import { PasskeyBrowserRequiredError } from "../../src/passkeykit-connector";
import {
  connector,
  ERROR_SCENARIOS,
  paymentClient,
  TOKEN,
  wallet,
  type ErrorScenario,
} from "./fixtures/error-scenarios";

const buildingBlockScenarios = ERROR_SCENARIOS.filter(
  (s): s is ErrorScenario & { buildingBlock: NonNullable<ErrorScenario["buildingBlock"]> } =>
    s.buildingBlock !== undefined,
);

async function outcome(trigger: () => unknown): Promise<unknown> {
  try {
    await trigger();
    return undefined;
  } catch (err) {
    return err;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("advanced.md building-block error contract", () => {
  it("covers each building block advanced.md lists", () => {
    expect(new Set(buildingBlockScenarios.map((s) => s.buildingBlock))).toEqual(
      new Set(["createVellarWallet", "createPasskeyKitConnector", "createPaymentClient", "createSessionStore"]),
    );
  });

  it("covers the WalletNotReadyError advanced.md names", () => {
    expect(buildingBlockScenarios.some((s) => s.covers.includes("advanced.md::WalletNotReadyError"))).toBe(true);
  });

  it.each(buildingBlockScenarios.map((s) => [s.id, s] as const))("%s", async (_id, scenario) => {
    const err = await outcome(scenario.trigger);
    if (scenario.expected === null) {
      expect(err).toBeUndefined();
      return;
    }
    expect(err).toBeInstanceOf(scenario.expected);
    const error = err as Error;
    expect(error.name).toBe(scenario.expected.name);
    expect(error.message.length).toBeGreaterThan(0);
  });
});

describe("happy paths through the same building blocks", () => {
  it("pay() after connect() submits instead of throwing WalletNotReadyError", async () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { credentials: {} });
    const w = wallet();
    await w.connect();
    await expect(w.pay({ to: "GDEST", token: TOKEN, amount: 1n })).resolves.toEqual({ hash: "txhash-abc" });
  });

  it("the connector signs on its own network", async () => {
    await expect(connector().signTransaction({ xdr: "AAAA", network: "testnet" })).resolves.toEqual({
      signedXdr: "AAAA",
    });
  });

  it("the connector connects inside a browser WebAuthn context", async () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { credentials: {} });
    await expect(connector().connectWallet("testnet")).resolves.toMatchObject({ accountId: "CWALLET" });
  });

  it("the payment client prepares and confirms a valid payment", async () => {
    const prepared = await paymentClient().preparePayment({ from: "GFROM", to: "GDEST", token: TOKEN, amount: 5n });
    expect(prepared.review).toMatchObject({ from: "GFROM", to: "GDEST", amount: 5n, network: "testnet" });
    await expect(prepared.confirm()).resolves.toEqual({ hash: "txhash-abc" });
  });
});

describe("error ordering on the facade", () => {
  it("WalletNotReadyError fires before any browser check on pay()", async () => {
    await expect(wallet().pay({ to: "GDEST", token: TOKEN, amount: 1n })).rejects.toBeInstanceOf(WalletNotReadyError);
  });

  it("connect() outside a browser is a PasskeyBrowserRequiredError, not WalletNotReadyError", async () => {
    await expect(wallet().connect()).rejects.toBeInstanceOf(PasskeyBrowserRequiredError);
  });
});
