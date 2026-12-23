// Issue #1021: createBalanceService().getBalancesBatch must correctly
// aggregate balances for several distinct assets in one call, attributing each
// balance to the right asset.
//
// FINDING (documented as a known limitation, covered by the tests below): the
// batching capability already exists (`getBalancesBatch`, added alongside
// `fetchBalancesBatch`), but "aggregated" means one service call, NOT one
// underlying reader call. `BalanceReader` exposes only
// `getTokenBalance(tokenContractId, holder)`, so a batch of N assets issues N
// concurrent reader calls. A true single-call multi-read would need a new
// reader method (e.g. a Soroban multi-simulate) and is out of scope here.

import { describe, expect, it, vi } from "vitest";
import {
  BatchBalanceSizeError,
  MAX_BATCH_BALANCE_SIZE,
  createBalanceService,
  type BalanceReader,
  type BatchBalanceResult,
  type TokenInfo,
} from "../../src/balances";

const HOLDER = "GAN5MFH3GGAWH2UTO5DDOMDRQK6E32CE2GPAMPQT6KEHEPNHVBKJEF6A";

const XLM: TokenInfo = { symbol: "XLM", contractId: "CXLM", decimals: 7 };
const USDC: TokenInfo = { symbol: "USDC", contractId: "CUSDC", decimals: 7 };
const EURC: TokenInfo = { symbol: "EURC", contractId: "CEURC", decimals: 7 };
const WBTC: TokenInfo = { symbol: "WBTC", contractId: "CWBTC", decimals: 8 };

/** Distinct, recognisable balance per asset so a mix-up cannot go unnoticed. */
const BALANCES: Record<string, bigint> = {
  CXLM: 1_000_000_000n,
  CUSDC: 250_000_000n,
  CEURC: 31_415_926n,
  CWBTC: 2_100_000n,
};

function readerFrom(balances: Record<string, bigint>, delayMs: (contractId: string) => number = () => 0) {
  return {
    getTokenBalance: vi.fn(async (contractId: string, _holder: string) => {
      const wait = delayMs(contractId);
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      const balance = balances[contractId];
      if (balance === undefined) throw new Error(`no balance fixture for ${contractId}`);
      return balance;
    }),
  } satisfies BalanceReader;
}

/** Index a batch result by asset, as a consumer rendering holdings would. */
function byAsset(results: BatchBalanceResult[]): Record<string, BatchBalanceResult> {
  return Object.fromEntries(results.map((result) => [result.contractId, result]));
}

describe("createBalanceService().getBalancesBatch multi-asset aggregation (#1021)", () => {
  describe("happy path: several distinct assets in one call", () => {
    it("returns one result per requested asset with each balance attributed correctly", async () => {
      const service = createBalanceService(readerFrom(BALANCES), []);
      const results = await service.getBalancesBatch(HOLDER, [XLM, USDC, EURC, WBTC]);

      expect(results).toHaveLength(4);
      expect(byAsset(results)).toEqual({
        CXLM: { contractId: "CXLM", success: true, amount: 1_000_000_000n },
        CUSDC: { contractId: "CUSDC", success: true, amount: 250_000_000n },
        CEURC: { contractId: "CEURC", success: true, amount: 31_415_926n },
        CWBTC: { contractId: "CWBTC", success: true, amount: 2_100_000n },
      });
    });

    it("returns results in request order, so the array can also be indexed positionally", async () => {
      const service = createBalanceService(readerFrom(BALANCES), []);
      const requested = [WBTC, XLM, EURC, USDC];
      const results = await service.getBalancesBatch(HOLDER, requested);
      expect(results.map((r) => r.contractId)).toEqual(requested.map((t) => t.contractId));
    });

    it("keeps attribution correct when slower reads finish last", async () => {
      // The first asset is the slowest, so completion order is the reverse of
      // request order. Results must still line up with the request, never with
      // the order the reads happened to settle.
      const delays: Record<string, number> = { CXLM: 40, CUSDC: 25, CEURC: 10, CWBTC: 0 };
      const service = createBalanceService(readerFrom(BALANCES, (id) => delays[id] ?? 0), []);
      const results = await service.getBalancesBatch(HOLDER, [XLM, USDC, EURC, WBTC]);

      expect(results.map((r) => r.contractId)).toEqual(["CXLM", "CUSDC", "CEURC", "CWBTC"]);
      for (const result of results) {
        expect(result).toEqual({ contractId: result.contractId, success: true, amount: BALANCES[result.contractId] });
      }
    });

    it("preserves a genuine zero balance as a success, distinct from a failed read", async () => {
      const service = createBalanceService(readerFrom({ ...BALANCES, CUSDC: 0n }), []);
      const results = byAsset(await service.getBalancesBatch(HOLDER, [XLM, USDC]));
      expect(results.CUSDC).toEqual({ contractId: "CUSDC", success: true, amount: 0n });
    });

    it("keeps full bigint precision beyond Number.MAX_SAFE_INTEGER", async () => {
      const huge = 170_141_183_460_469_231_731_687_303_715_884_105_727n; // i128 max
      const service = createBalanceService(readerFrom({ CXLM: huge, CUSDC: huge - 1n }), []);
      const results = byAsset(await service.getBalancesBatch(HOLDER, [XLM, USDC]));
      expect(results.CXLM).toEqual({ contractId: "CXLM", success: true, amount: huge });
      expect(results.CUSDC).toEqual({ contractId: "CUSDC", success: true, amount: huge - 1n });
    });

    it("attributes every balance correctly at the maximum batch size", async () => {
      const tokens = Array.from({ length: MAX_BATCH_BALANCE_SIZE }, (_, i) => ({
        symbol: `T${i}`,
        contractId: `CTOKEN${i}`,
        decimals: 7,
      }));
      const balances = Object.fromEntries(tokens.map((t, i) => [t.contractId, BigInt(i + 1) * 1_000_003n]));
      // Reverse-staggered delays so the last asset settles first.
      const service = createBalanceService(
        readerFrom(balances, (id) => (MAX_BATCH_BALANCE_SIZE - Number(id.replace("CTOKEN", ""))) % 5),
        [],
      );

      const results = await service.getBalancesBatch(HOLDER, tokens);

      expect(results).toHaveLength(MAX_BATCH_BALANCE_SIZE);
      results.forEach((result, i) => {
        expect(result).toEqual({ contractId: `CTOKEN${i}`, success: true, amount: BigInt(i + 1) * 1_000_003n });
      });
    });
  });

  describe("how the aggregation reads: one reader call per asset (known limitation)", () => {
    it("issues exactly one reader call per requested asset, for the requested holder", async () => {
      const reader = readerFrom(BALANCES);
      const service = createBalanceService(reader, []);
      await service.getBalancesBatch(HOLDER, [XLM, USDC, EURC, WBTC]);

      // BalanceReader has no multi-asset method, so N assets means N reads.
      expect(reader.getTokenBalance).toHaveBeenCalledTimes(4);
      expect(reader.getTokenBalance.mock.calls.map(([id]) => id).sort()).toEqual(["CEURC", "CUSDC", "CWBTC", "CXLM"]);
      for (const [, holder] of reader.getTokenBalance.mock.calls) {
        expect(holder).toBe(HOLDER);
      }
    });

    it("runs the reads concurrently, not one after another", async () => {
      let inFlight = 0;
      let peak = 0;
      const reader: BalanceReader = {
        async getTokenBalance(contractId) {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 5));
          inFlight -= 1;
          return BALANCES[contractId] ?? 0n;
        },
      };
      await createBalanceService(reader, []).getBalancesBatch(HOLDER, [XLM, USDC, EURC, WBTC]);
      expect(peak).toBe(4);
    });

    it("reads a duplicated asset once per request entry rather than silently deduping", async () => {
      const reader = readerFrom(BALANCES);
      const results = await createBalanceService(reader, []).getBalancesBatch(HOLDER, [XLM, XLM]);
      expect(results).toEqual([
        { contractId: "CXLM", success: true, amount: 1_000_000_000n },
        { contractId: "CXLM", success: true, amount: 1_000_000_000n },
      ]);
      expect(reader.getTokenBalance).toHaveBeenCalledTimes(2);
    });
  });

  describe("failure modes", () => {
    it("reports a failed asset against the right contractId without disturbing the others", async () => {
      const reader: BalanceReader = {
        async getTokenBalance(contractId) {
          if (contractId === "CUSDC") throw new Error("simulation failed: trustline frozen");
          return BALANCES[contractId] ?? 0n;
        },
      };
      const results = await createBalanceService(reader, []).getBalancesBatch(HOLDER, [XLM, USDC, EURC]);

      expect(results).toEqual([
        { contractId: "CXLM", success: true, amount: 1_000_000_000n },
        { contractId: "CUSDC", success: false, error: "simulation failed: trustline frozen" },
        { contractId: "CEURC", success: true, amount: 31_415_926n },
      ]);
    });

    it("keeps every success when several assets fail, each with its own error", async () => {
      const reader: BalanceReader = {
        async getTokenBalance(contractId) {
          if (contractId === "CXLM") throw new Error("rpc timeout");
          if (contractId === "CEURC") throw new Error("contract not found");
          return BALANCES[contractId] ?? 0n;
        },
      };
      const results = byAsset(await createBalanceService(reader, []).getBalancesBatch(HOLDER, [XLM, USDC, EURC, WBTC]));

      expect(results.CXLM).toEqual({ contractId: "CXLM", success: false, error: "rpc timeout" });
      expect(results.CEURC).toEqual({ contractId: "CEURC", success: false, error: "contract not found" });
      expect(results.CUSDC).toEqual({ contractId: "CUSDC", success: true, amount: 250_000_000n });
      expect(results.CWBTC).toEqual({ contractId: "CWBTC", success: true, amount: 2_100_000n });
    });

    it("returns a result for every asset even when all of them fail", async () => {
      const reader: BalanceReader = { getTokenBalance: vi.fn().mockRejectedValue(new Error("rpc down")) };
      const results = await createBalanceService(reader, []).getBalancesBatch(HOLDER, [XLM, USDC]);
      expect(results).toEqual([
        { contractId: "CXLM", success: false, error: "rpc down" },
        { contractId: "CUSDC", success: false, error: "rpc down" },
      ]);
    });

    it("stringifies a non-Error rejection", async () => {
      const reader: BalanceReader = { getTokenBalance: vi.fn().mockRejectedValue("plain string failure") };
      const results = await createBalanceService(reader, []).getBalancesBatch(HOLDER, [XLM]);
      expect(results).toEqual([{ contractId: "CXLM", success: false, error: "plain string failure" }]);
    });

    it("returns an empty array and never reads for an empty request", async () => {
      const reader = readerFrom(BALANCES);
      await expect(createBalanceService(reader, [XLM]).getBalancesBatch(HOLDER, [])).resolves.toEqual([]);
      expect(reader.getTokenBalance).not.toHaveBeenCalled();
    });

    it("accepts exactly the maximum batch size", async () => {
      const tokens = Array.from({ length: MAX_BATCH_BALANCE_SIZE }, (_, i) => ({
        symbol: `T${i}`,
        contractId: `C${i}`,
        decimals: 7,
      }));
      const reader: BalanceReader = { getTokenBalance: vi.fn().mockResolvedValue(1n) };
      const results = await createBalanceService(reader, []).getBalancesBatch(HOLDER, tokens);
      expect(results).toHaveLength(MAX_BATCH_BALANCE_SIZE);
    });

    it("rejects a batch over the maximum with BatchBalanceSizeError and reads nothing", async () => {
      const tokens = Array.from({ length: MAX_BATCH_BALANCE_SIZE + 1 }, (_, i) => ({
        symbol: `T${i}`,
        contractId: `C${i}`,
        decimals: 7,
      }));
      const reader: BalanceReader = { getTokenBalance: vi.fn() };

      const error = await createBalanceService(reader, []).getBalancesBatch(HOLDER, tokens).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BatchBalanceSizeError);
      expect(error).toMatchObject({
        name: "BatchBalanceSizeError",
        maxSize: MAX_BATCH_BALANCE_SIZE,
        requested: MAX_BATCH_BALANCE_SIZE + 1,
      });
      expect((error as Error).message).toBe(
        `batch balance request exceeds max size of ${MAX_BATCH_BALANCE_SIZE}, got ${MAX_BATCH_BALANCE_SIZE + 1}`,
      );
      expect(reader.getTokenBalance).not.toHaveBeenCalled();
    });
  });

  describe("relationship to the service's configured tokens and to getBalances", () => {
    it("reads the assets passed to the call, not the ones the service was configured with", async () => {
      const reader = readerFrom(BALANCES);
      const service = createBalanceService(reader, [XLM, USDC]);
      const results = await service.getBalancesBatch(HOLDER, [EURC, WBTC]);

      expect(results.map((r) => r.contractId)).toEqual(["CEURC", "CWBTC"]);
      expect(reader.getTokenBalance.mock.calls.map(([id]) => id).sort()).toEqual(["CEURC", "CWBTC"]);
    });

    it("leaves getBalances (configured tokens) unaffected by a batch call", async () => {
      const service = createBalanceService(readerFrom(BALANCES), [XLM, USDC]);
      await service.getBalancesBatch(HOLDER, [EURC]);
      await expect(service.getBalances(HOLDER)).resolves.toEqual([
        { ...XLM, amount: 1_000_000_000n },
        { ...USDC, amount: 250_000_000n },
      ]);
    });

    it("contrasts with getBalances, which rejects outright when any single read fails", async () => {
      const reader: BalanceReader = {
        async getTokenBalance(contractId) {
          if (contractId === "CUSDC") throw new Error("rpc down");
          return BALANCES[contractId] ?? 0n;
        },
      };
      const service = createBalanceService(reader, [XLM, USDC]);

      await expect(service.getBalances(HOLDER)).rejects.toThrow("rpc down");
      const batch = await service.getBalancesBatch(HOLDER, [XLM, USDC]);
      expect(batch.map((r) => r.success)).toEqual([true, false]);
    });

    it("does not mix balances between holders across separate calls", async () => {
      const perHolder: Record<string, Record<string, bigint>> = {
        HOLDER_A: { CXLM: 1n, CUSDC: 2n },
        HOLDER_B: { CXLM: 10n, CUSDC: 20n },
      };
      const reader: BalanceReader = {
        async getTokenBalance(contractId, holder) {
          return perHolder[holder]?.[contractId] ?? 0n;
        },
      };
      const service = createBalanceService(reader, []);
      const [a, b] = await Promise.all([
        service.getBalancesBatch("HOLDER_A", [XLM, USDC]),
        service.getBalancesBatch("HOLDER_B", [XLM, USDC]),
      ]);

      expect(byAsset(a)).toMatchObject({ CXLM: { amount: 1n }, CUSDC: { amount: 2n } });
      expect(byAsset(b)).toMatchObject({ CXLM: { amount: 10n }, CUSDC: { amount: 20n } });
    });

    it("does not mutate the requested token list", async () => {
      const requested = [XLM, USDC];
      const snapshot = structuredClone(requested);
      await createBalanceService(readerFrom(BALANCES), []).getBalancesBatch(HOLDER, requested);
      expect(requested).toEqual(snapshot);
    });
  });
});
