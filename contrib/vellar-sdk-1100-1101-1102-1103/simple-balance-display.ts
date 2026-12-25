// Example: compose `createBalanceService` and `formatTokenAmount`
// (src/balances.ts) for the common, simple use case of displaying a
// formatted balance to an end user, covering both the common 7-decimal
// asset and one with a different decimals value.
//
// Run with: npx tsx simple-balance-display.ts

import { createBalanceService, formatTokenAmount, type BalanceReader, type TokenInfo } from "../../src/balances";

export interface DisplayBalance {
  symbol: string;
  formatted: string;
}

/** Fetches every configured token's balance for `holder` and formats each for
 * display, in one call. */
export async function getDisplayBalances(
  reader: BalanceReader,
  tokens: TokenInfo[],
  holder: string,
): Promise<DisplayBalance[]> {
  const service = createBalanceService(reader, tokens);
  const balances = await service.getBalances(holder);
  return balances.map((b) => ({
    symbol: b.symbol,
    formatted: formatTokenAmount(b.amount, b.decimals),
  }));
}

async function main() {
  // A mock reader standing in for a real RPC-backed one (createRpcBalanceReader
  // from "vellar-sdk/rpc"), so this example runs offline.
  const reader: BalanceReader = {
    async getTokenBalance(contractId) {
      const amounts: Record<string, bigint> = {
        CXLM00000000000000000000000000000000000000000000000000: 1_250_000_000n, // 7 decimals
        CGOLD00000000000000000000000000000000000000000000000000: 42_500n, // 2 decimals
      };
      return amounts[contractId] ?? 0n;
    },
  };

  const tokens: TokenInfo[] = [
    { symbol: "XLM", contractId: "CXLM00000000000000000000000000000000000000000000000000", decimals: 7 },
    { symbol: "GOLD", contractId: "CGOLD00000000000000000000000000000000000000000000000000", decimals: 2 },
  ];

  const display = await getDisplayBalances(reader, tokens, "GHOLDER");
  for (const { symbol, formatted } of display) {
    console.log(`${symbol}: ${formatted}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
