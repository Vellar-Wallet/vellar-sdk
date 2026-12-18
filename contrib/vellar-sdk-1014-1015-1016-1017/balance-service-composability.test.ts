// Issue #1016: createBalanceService composes with any caller-supplied
// BalanceReader (createRpcBalanceReader is one implementation, not a hardcoded
// dependency). These tests show the service:
//
//   1. delegates every balance query to the supplied reader, with the token's
//      contractId and the holder, and returns the reader's value unchanged;
//   2. makes no network calls of its own (fetch is stubbed to fail, and
//      src/balances.ts imports nothing, so it cannot reach stellar-sdk's RPC);
//   3. changes behaviour when a different reader is swapped in, so the reader
//      is genuinely used rather than accepted and ignored.
//
// Reader interface contract (see src/balances.ts `BalanceReader`):
//   getTokenBalance(tokenContractId: string, holder: string): Promise<bigint>
// resolving to raw base units, or rejecting to signal a per-token failure.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBalanceService, type BalanceReader, type TokenInfo } from "../../src/balances";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const HOLDER = "CHOLDER";
const OTHER_HOLDER = "COTHER";
const TOKENS: TokenInfo[] = [
  { symbol: "XLM", contractId: "CNATIVE", decimals: 7 },
  { symbol: "USDC", contractId: "CUSDC", decimals: 7 },
];

/** A reader backed by a fixed in-memory table keyed by `${contractId}:${holder}`. */
function tableReader(table: Record<string, bigint>): BalanceReader & {
  getTokenBalance: ReturnType<typeof vi.fn>;
} {
  return {
    getTokenBalance: vi.fn(async (contractId: string, holder: string) => {
      const key = `${contractId}:${holder}`;
      if (!(key in table)) throw new Error(`no balance for ${key}`);
      return table[key]!;
    }),
  };
}

describe("createBalanceService delegates to the supplied reader (#1016)", () => {
  const fetchSpy = vi.fn(() => {
    throw new Error("createBalanceService must not make its own network calls");
  });

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchSpy.mockClear();
  });

  it("asks the reader for each token with its contractId and the holder", async () => {
    const reader = tableReader({ "CNATIVE:CHOLDER": 5n, "CUSDC:CHOLDER": 7n });
    await createBalanceService(reader, TOKENS).getBalances(HOLDER);

    expect(reader.getTokenBalance).toHaveBeenCalledTimes(TOKENS.length);
    expect(reader.getTokenBalance).toHaveBeenCalledWith("CNATIVE", HOLDER);
    expect(reader.getTokenBalance).toHaveBeenCalledWith("CUSDC", HOLDER);
  });

  it("returns exactly what the reader resolves, merged with the token info", async () => {
    const reader = tableReader({ "CNATIVE:CHOLDER": 123_4567890n, "CUSDC:CHOLDER": 0n });
    const balances = await createBalanceService(reader, TOKENS).getBalances(HOLDER);

    expect(balances).toEqual([
      { ...TOKENS[0], amount: 123_4567890n },
      { ...TOKENS[1], amount: 0n },
    ]);
  });

  it("routes getBalancesBatch through the same reader", async () => {
    const reader = tableReader({ "CNATIVE:CHOLDER": 9n });
    const results = await createBalanceService(reader, TOKENS).getBalancesBatch(HOLDER, [
      { contractId: "CNATIVE" },
      { contractId: "CMISSING" },
    ]);

    expect(reader.getTokenBalance).toHaveBeenCalledWith("CNATIVE", HOLDER);
    expect(reader.getTokenBalance).toHaveBeenCalledWith("CMISSING", HOLDER);
    expect(results).toEqual([
      { contractId: "CNATIVE", success: true, amount: 9n },
      { contractId: "CMISSING", success: false, error: "no balance for CMISSING:CHOLDER" },
    ]);
  });

  it("surfaces a reader rejection from getBalances instead of retrying elsewhere", async () => {
    const reader = tableReader({ "CNATIVE:CHOLDER": 1n });
    await expect(createBalanceService(reader, TOKENS).getBalances(HOLDER)).rejects.toThrow(
      "no balance for CUSDC:CHOLDER",
    );
  });

  it("makes no network calls of its own", async () => {
    const reader = tableReader({ "CNATIVE:CHOLDER": 1n, "CUSDC:CHOLDER": 2n });
    const service = createBalanceService(reader, TOKENS);
    await service.getBalances(HOLDER);
    await service.getBalancesBatch(HOLDER, TOKENS);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("lives in a module with no imports, so it cannot reach stellar-sdk RPC itself", () => {
    const source = readFileSync(resolve(repoRoot, "src/balances.ts"), "utf8");
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toContain("@stellar/stellar-sdk");
  });
});

describe("swapping the reader changes the service's behaviour (#1016)", () => {
  it("returns different balances for the same holder when given a different reader", async () => {
    const readerA = tableReader({ "CNATIVE:CHOLDER": 100n, "CUSDC:CHOLDER": 200n });
    const readerB = tableReader({ "CNATIVE:CHOLDER": 1n, "CUSDC:CHOLDER": 2n });

    const fromA = await createBalanceService(readerA, TOKENS).getBalances(HOLDER);
    const fromB = await createBalanceService(readerB, TOKENS).getBalances(HOLDER);

    expect(fromA.map((b) => b.amount)).toEqual([100n, 200n]);
    expect(fromB.map((b) => b.amount)).toEqual([1n, 2n]);
    // Each service only ever talks to its own reader.
    expect(readerA.getTokenBalance).toHaveBeenCalledTimes(2);
    expect(readerB.getTokenBalance).toHaveBeenCalledTimes(2);
  });

  it("turns success into per-item failure when the swapped-in reader fails", async () => {
    const healthy = tableReader({ "CNATIVE:CHOLDER": 5n, "CUSDC:CHOLDER": 6n });
    const failing: BalanceReader = {
      getTokenBalance: vi.fn().mockRejectedValue(new Error("reader offline")),
    };

    const ok = await createBalanceService(healthy, TOKENS).getBalancesBatch(HOLDER, TOKENS);
    const bad = await createBalanceService(failing, TOKENS).getBalancesBatch(HOLDER, TOKENS);

    expect(ok.every((r) => r.success)).toBe(true);
    expect(bad).toEqual([
      { contractId: "CNATIVE", success: false, error: "reader offline" },
      { contractId: "CUSDC", success: false, error: "reader offline" },
    ]);
  });

  it("follows the reader's own per-holder logic", async () => {
    // A reader that keys only on holder shows the service passes the holder
    // through untouched rather than substituting its own.
    const perHolder: BalanceReader = {
      getTokenBalance: async (_contractId, holder) => (holder === OTHER_HOLDER ? 42n : 0n),
    };
    const service = createBalanceService(perHolder, TOKENS);

    expect((await service.getBalances(HOLDER)).map((b) => b.amount)).toEqual([0n, 0n]);
    expect((await service.getBalances(OTHER_HOLDER)).map((b) => b.amount)).toEqual([42n, 42n]);
  });
});
