// #1089: the x402.md slice of the error-code coverage effort.
//
// Every error condition website/content/docs/x402.md documents, replayed end
// to end through the real `createVellarWallet` construction and
// `wallet.x402.fetch` path, asserting the specific typed error, never a
// generic failure. Fixtures come from ./fixtures/x402-error-fixtures.ts; the
// sibling slices are spend-controls-contract.test.ts here and the advanced.md
// contract test (#1091).

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EXPIRATION_LEDGER_OFFSET,
  LATEST_LEDGER,
  fixtureById,
  fixturesFor,
} from "./fixtures/x402-error-fixtures";
import { checkRun, runFixture } from "./harness";
import { PaymentRejectedError } from "../../src/x402-types";

vi.mock("../../src/x402-types", async (orig) => (await import("./catalog-shim")).shimX402Types(orig));

afterEach(() => vi.restoreAllMocks());

const PAGE = "x402.md";

describe(`${PAGE} documented error conditions, through the real SDK path`, () => {
  it.each(fixturesFor(PAGE).map((f) => [f.id, f] as const))("%s", async (_id, fixture) => {
    const run = await runFixture(fixture);
    expect(checkRun(fixture, run)).toEqual([]);
  });

  it.each(
    fixturesFor(PAGE)
      .filter((f) => "error" in f.expect)
      .map((f) => [f.id, f] as const),
  )("%s throws exactly its documented class, not a subclass or a plain Error", async (_id, fixture) => {
    const run = await runFixture(fixture);
    const expected = (fixture.expect as { error: abstract new (...a: never[]) => Error }).error;
    expect(run.error).toBeInstanceOf(Error);
    expect(Object.getPrototypeOf(run.error)).toBe(expected.prototype);
  });
});

describe(`${PAGE} X402NotConfiguredError: every trigger is the same typed error`, () => {
  const ids = [
    "x402-not-configured/no-x402-config",
    "x402-not-configured/rpc-url-missing",
    "x402-not-configured/rpc-url-empty",
    "x402-not-configured/rpc-url-unparseable",
  ];

  it("construction-time triggers fail in createVellarWallet, before any wallet.x402 call", async () => {
    for (const id of ids.filter((i) => i.includes("rpc-url"))) {
      const fixture = fixtureById(id);
      expect(fixture.path).toBe("construct");
      const run = await runFixture(fixture);
      expect(run.error, id).toBeDefined();
      expect(run.requests, id).toEqual([]);
    }
  });

  it("the unconfigured trigger surfaces as a rejected promise from wallet.x402.fetch", async () => {
    const run = await runFixture(fixtureById("x402-not-configured/no-x402-config"));
    expect(run.error).toBeDefined();
    expect(run.requests).toEqual([]);
  });
});

describe(`${PAGE} facilitator refusals after signing`, () => {
  it("the credential-type rejection carries the facilitator's exact code as its reason", async () => {
    const run = await runFixture(fixtureById("facilitator/unsupported-credential-type"));
    expect(run.error).toBeInstanceOf(PaymentRejectedError);
    expect((run.error as PaymentRejectedError).reason).toBe(
      "invalid_exact_stellar_payload_unsupported_credential_type",
    );
    expect(run.results).toEqual([]);
  });

  it("auth entry expiration: the signature was bound to a ledger, and the dead payload is not retried", async () => {
    const run = await runFixture(fixtureById("facilitator/auth-entry-expired"));
    expect(run.error).toBeInstanceOf(PaymentRejectedError);
    expect(run.signedExpirationLedgers).toHaveLength(1);
    const [bound] = run.signedExpirationLedgers;
    expect(bound).toBeGreaterThan(LATEST_LEDGER);
    expect(bound).toBeLessThanOrEqual(LATEST_LEDGER + EXPIRATION_LEDGER_OFFSET);
    // One probe, one paid attempt: no retry of the same payload can succeed.
    expect(run.requests.filter((r) => r.paymentSignature)).toHaveLength(1);
  });

  it("happy path: the identical pipeline settles when the facilitator accepts", async () => {
    const run = await runFixture(fixtureById("x402/happy-path"));
    expect(run.error).toBeUndefined();
    expect(run.results[0]?.paid).toBe(true);
    expect(run.requests[1]?.paymentSignature).toBeTruthy();
  });
});
