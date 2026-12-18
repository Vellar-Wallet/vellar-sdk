// Pre-settlement rejection (#1047): the facilitator's re-simulation catches an
// over-budget payment and the SDK surfaces it as a typed PaymentRejectedError
// BEFORE anything settles — no settlement object, no transaction hash.
//
// The on-chain spending-limit policy runs inside __check_auth, which
// re-simulation executes (website/content/docs/x402.md "Re-simulation, not
// signature validation"). These tests pin the client-side half of that
// guarantee: a mocked facilitator re-simulation refusal never produces a
// settlement.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Address, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { createX402Client, type FetchLike } from "./x402-client";
import {
  FeeExceedsMaximumError,
  PaymentRejectedError,
  type SmartAccountX402Signer,
} from "./x402-types";
import {
  C_ADDRESS,
  PAYTO,
  SIM_SOURCE,
  TOKEN,
  facilitatorRefusal,
  requirements,
  response402,
} from "./x402-test-fixtures";

const OVER_BUDGET_AMOUNT = "5000000";
const RE_SIMULATION_REFUSAL =
  "re-simulation rejected: spending-limit policy exceeded its tumbling-window cap";

/** A valid unsigned V1 auth entry authorising exactly the intended transfer. */
function unsignedAuthEntry(): xdr.SorobanAuthorizationEntry {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(C_ADDRESS).toScAddress(),
        nonce: xdr.Int64.fromString("1"),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(TOKEN).toScAddress(),
          functionName: "transfer",
          args: [
            nativeToScVal(C_ADDRESS, { type: "address" }),
            nativeToScVal(PAYTO, { type: "address" }),
            nativeToScVal(5_000_000n, { type: "i128" }),
          ],
        }),
      ),
      subInvocations: [],
    }),
  });
}

/** Signer stub that echoes the entry back (guards are not under test here). */
const echoSigner: SmartAccountX402Signer = {
  address: C_ADDRESS,
  async signAuthEntry(entryXdr: string) {
    return entryXdr;
  },
};

function client(fetchImpl: FetchLike) {
  return createX402Client({
    signer: echoSigner,
    rpcUrl: "https://soroban-testnet.stellar.org",
    network: "testnet",
    simulationSourceAccount: SIM_SOURCE,
    fetchImpl,
  });
}

/**
 * Fetch double: first call is the unpaid probe (402 + over-budget requirements),
 * the paid retry is a mocked facilitator re-simulation refusal. maxAmount is
 * always above the required amount so no client-side guard can be what refuses
 * the payment.
 */
function overBudgetPipeline() {
  let calls = 0;
  const fetchImpl: FetchLike = vi.fn(async () => {
    calls += 1;
    if (calls <= 1) return response402([requirements({ amount: OVER_BUDGET_AMOUNT })]);
    return facilitatorRefusal("spend_ceiling", { error: RE_SIMULATION_REFUSAL });
  });
  return fetchImpl;
}

beforeEach(() => {
  vi.spyOn(AssembledTransaction, "build").mockResolvedValue({
    built: {
      operations: [{ auth: [unsignedAuthEntry()] }],
      toXDR: () => "mock-built-transaction-xdr",
    },
  } as never);
  vi.spyOn(rpc.Server.prototype, "getLatestLedger").mockResolvedValue({
    sequence: 1_000_000,
  } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("over-budget payment rejected during re-simulation (#1047)", () => {
  it("surfaces the refusal as PaymentRejectedError, not a settlement", async () => {
    const err = await client(overBudgetPipeline())
      .fetch("https://res.test/paid", { maxAmount: 10_000_000n })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect((err as PaymentRejectedError).name).toBe("PaymentRejectedError");
    expect((err as PaymentRejectedError).reason).toMatch(/spending-limit|tumbling/i);
  });

  it("produces no settlement object and no transaction hash", async () => {
    const err = await client(overBudgetPipeline())
      .fetch("https://res.test/paid", { maxAmount: 10_000_000n })
      .catch((e: unknown) => e);

    // Rejected before settlement is read — nothing resembling a settlement
    // was ever produced for this payment.
    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect(err).not.toBeInstanceOf(FeeExceedsMaximumError);
    const asRecord = err as Record<string, unknown>;
    expect(asRecord.settlement).toBeUndefined();
    expect(asRecord.transaction).toBeUndefined();
    expect(asRecord.hash).toBeUndefined();
  });

  it("never retries after the re-simulation refusal (nothing to settle)", async () => {
    const fetchImpl = overBudgetPipeline();

    await expect(
      client(fetchImpl).fetch("https://res.test/paid", { maxAmount: 10_000_000n }),
    ).rejects.toBeInstanceOf(PaymentRejectedError);

    // Initial probe + one paid retry. No further settlement attempt.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
