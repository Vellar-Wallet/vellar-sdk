import { describe, expect, it, vi } from "vitest";
import type { BalanceReader, TokenInfo } from "../../src/balances";
import { getDisplayBalances } from "./simple-balance-display";

describe("getDisplayBalances (#1103)", () => {
  it("formats a 7-decimal asset balance for display", async () => {
    const reader: BalanceReader = { getTokenBalance: vi.fn().mockResolvedValue(1_250_000_000n) };
    const tokens: TokenInfo[] = [{ symbol: "XLM", contractId: "CXLM", decimals: 7 }];

    const result = await getDisplayBalances(reader, tokens, "GHOLDER");

    expect(result).toEqual([{ symbol: "XLM", formatted: "125" }]);
  });

  it("formats a differently-decimaled asset balance for display", async () => {
    const reader: BalanceReader = { getTokenBalance: vi.fn().mockResolvedValue(42_500n) };
    const tokens: TokenInfo[] = [{ symbol: "GOLD", contractId: "CGOLD", decimals: 2 }];

    const result = await getDisplayBalances(reader, tokens, "GHOLDER");

    expect(result).toEqual([{ symbol: "GOLD", formatted: "425" }]);
  });

  it("formats multiple assets with different decimals in one call", async () => {
    const reader: BalanceReader = {
      getTokenBalance: vi.fn((contractId: string) =>
        Promise.resolve(contractId === "CXLM" ? 1_250_000_000n : 42_500n),
      ),
    };
    const tokens: TokenInfo[] = [
      { symbol: "XLM", contractId: "CXLM", decimals: 7 },
      { symbol: "GOLD", contractId: "CGOLD", decimals: 2 },
    ];

    const result = await getDisplayBalances(reader, tokens, "GHOLDER");

    expect(result).toEqual([
      { symbol: "XLM", formatted: "125" },
      { symbol: "GOLD", formatted: "425" },
    ]);
  });

  it("formats a zero balance without a decimal point", async () => {
    const reader: BalanceReader = { getTokenBalance: vi.fn().mockResolvedValue(0n) };
    const tokens: TokenInfo[] = [{ symbol: "XLM", contractId: "CXLM", decimals: 7 }];

    const result = await getDisplayBalances(reader, tokens, "GHOLDER");

    expect(result).toEqual([{ symbol: "XLM", formatted: "0" }]);
  });
});
