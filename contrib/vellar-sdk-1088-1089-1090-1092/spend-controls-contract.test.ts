// #1090: the buyers/spend-controls.md slice of the error-code coverage effort.
//
// Every error condition the page documents, fed through the real
// `wallet.x402.fetch` path. The page describes two independent layers, and
// these tests keep them apart:
//   - maxAmount: client-side, BEFORE signing -> MaxAmountExceededError.
//   - the on-chain spending-limit policy: tumbling window, enforced during the
//     facilitator's re-simulation AFTER signing -> PaymentRejectedError.
// Fixtures come from ./fixtures/x402-error-fixtures.ts.

import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureById, fixturesFor } from "./fixtures/x402-error-fixtures";
import { checkRun, runFixture } from "./harness";
import { MaxAmountExceededError, PaymentRejectedError } from "../../src/x402-types";

vi.mock("../../src/x402-types", async (orig) => (await import("./catalog-shim")).shimX402Types(orig));

afterEach(() => vi.restoreAllMocks());

const PAGE = "buyers/spend-controls.md";

describe(`${PAGE} documented error conditions, through the real SDK path`, () => {
  it.each(fixturesFor(PAGE).map((f) => [f.id, f] as const))("%s", async (_id, fixture) => {
    const run = await runFixture(fixture);
    expect(checkRun(fixture, run)).toEqual([]);
  });
});

describe("MaxAmountExceededError vs the on-chain spending-limit rejection", () => {
  it("maxAmount trips before signing and is never reported as a policy rejection", async () => {
    const fixture = fixtureById("spend/max-amount-exceeded");
    // The facilitator in this fixture WOULD refuse on policy; it must never be asked.
    expect(fixture.facilitator).toBeDefined();
    const run = await runFixture(fixture);
    expect(run.error).toBeInstanceOf(MaxAmountExceededError);
    expect(run.error).not.toBeInstanceOf(PaymentRejectedError);
    expect(run.signedExpirationLedgers).toEqual([]);
    expect(run.requests.some((r) => r.paymentSignature)).toBe(false);
    const err = run.error as MaxAmountExceededError;
    expect(err.required).toBe(5_000_000n);
    expect(err.maxAmount).toBe(1_000_000n);
  });

  it("the on-chain rejection happens after signing and is never reported as MaxAmountExceededError", async () => {
    const run = await runFixture(fixtureById("spend/on-chain-spending-limit-window"));
    expect(run.error).toBeInstanceOf(PaymentRejectedError);
    expect(run.error).not.toBeInstanceOf(MaxAmountExceededError);
    expect(run.signedExpirationLedgers).toHaveLength(1);
    expect(run.requests.filter((r) => r.paymentSignature)).toHaveLength(1);
    expect(run.results).toEqual([]);
  });

  it("same price, same facilitator: only maxAmount decides which layer refuses", () => {
    const client = fixtureById("spend/max-amount-exceeded");
    const chain = fixtureById("spend/on-chain-spending-limit-window");
    expect(client.challenge).toEqual(chain.challenge);
    expect(client.facilitator).toEqual(chain.facilitator);
    expect(client.fetchOptions!.maxAmount).toBeLessThan(5_000_000n);
    expect(chain.fetchOptions!.maxAmount).toBeGreaterThanOrEqual(5_000_000n);
  });

  it("a policy rejection for a different token is the same typed error as a window rejection", async () => {
    const window = await runFixture(fixtureById("spend/on-chain-spending-limit-window"));
    const token = await runFixture(fixtureById("spend/policy-token-mismatch"));
    expect(Object.getPrototypeOf(token.error)).toBe(Object.getPrototypeOf(window.error));
    expect((token.error as PaymentRejectedError).reason).not.toBe(
      (window.error as PaymentRejectedError).reason,
    );
  });

  it("window reset during a burst: the SDK adds no refusal of its own across the boundary", async () => {
    const run = await runFixture(fixtureById("spend/window-reset-burst-up-to-2x"));
    expect(run.error).toBeUndefined();
    expect(run.results.map((r) => r.paid)).toEqual([true, true]);
  });
});
