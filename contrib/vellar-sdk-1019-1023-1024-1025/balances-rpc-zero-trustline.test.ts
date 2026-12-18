// Issue #1024: an account with no trustline for the queried asset genuinely
// holds a zero balance — a normal state, not an RPC failure — and
// createRpcBalanceReader must report it as a clean `0n` rather than throwing.
// Companion contract: a genuine RPC/connectivity/simulation failure must
// throw a clear, distinguishable error and must never masquerade as that
// zero. Cross-ref: contrib/balances-rpc-trustlines.test.ts (issue #269) for
// the trustline edge-case work this extends.
//
// Mocking follows the established pattern in that file: @stellar/stellar-sdk
// is mocked at the module boundary and the mock RPC server's behavior is
// keyed by the reader's rpcUrl, so each scenario gets its own reader.

import { describe, expect, it, vi } from "vitest";
import { createRpcBalanceReader } from "../../src/balances-rpc";

vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const original = await importOriginal<typeof import("@stellar/stellar-sdk")>();
  return {
    ...original,
    rpc: {
      ...original.rpc,
      Server: vi.fn().mockImplementation((rpcUrl: string) => ({
        simulateTransaction: async () => {
          if (rpcUrl.includes("no-trustline")) {
            return { kind: "ok", result: { retval: { zeroBalance: true } } };
          }
          if (rpcUrl.includes("sim-error")) {
            return { kind: "error", error: "simulation failed: HostError" };
          }
          if (rpcUrl.includes("network-fail")) {
            throw new Error("connectivity failure: ECONNREFUSED");
          }
          throw new Error(`unexpected rpcUrl in test mock: ${rpcUrl}`);
        },
      })),
      Api: {
        ...original.rpc.Api,
        isSimulationSuccess: (sim: { kind?: string }) => sim.kind === "ok",
      },
    },
    scValToBigInt: (val: { zeroBalance?: boolean }) => {
      if (val && val.zeroBalance) {
        return 0n;
      }
      throw new Error("unexpected scVal retval in test mock");
    },
  };
});

const HOLDER = "GAN5MFH3GGAWH2UTO5DDOMDRQK6E32CE2GPAMPQT6KEHEPNHVBKJEF6A";
const USDC_CONTRACT = "CC24EVD6SD7WF2U4GSIBGU7V6LCN3MLZOJZAZCRQNDS3X6KYIL45K2E3";

function readerFor(scenario: string) {
  return createRpcBalanceReader({
    rpcUrl: `https://rpc.example/${scenario}`,
    networkPassphrase: "Test SDF Network ; September 2015",
  });
}

describe("createRpcBalanceReader no-trustline zero vs RPC error (#1024)", () => {
  it("returns a clean zero balance for an account with no trustline — not a thrown error", async () => {
    const reader = readerFor("no-trustline");
    await expect(reader.getTokenBalance(USDC_CONTRACT, HOLDER)).resolves.toBe(0n);
  });

  it("throws a clear, distinguishable error when the RPC simulation genuinely fails", async () => {
    const reader = readerFor("sim-error");
    await expect(reader.getTokenBalance(USDC_CONTRACT, HOLDER)).rejects.toThrow(/Balance read failed for .*simulation failed/);
  });

  it("throws (never a silent zero) when the RPC call itself fails", async () => {
    const reader = readerFor("network-fail");
    await expect(reader.getTokenBalance(USDC_CONTRACT, HOLDER)).rejects.toThrow(/connectivity failure/);
  });

  it("distinguishes the no-trustline zero from a genuine RPC failure", async () => {
    const zero = await readerFor("no-trustline").getTokenBalance(USDC_CONTRACT, HOLDER);
    expect(zero).toBe(0n);

    let thrown: unknown;
    try {
      await readerFor("sim-error").getTokenBalance(USDC_CONTRACT, HOLDER);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toContain("Balance read failed for");
  });
});
