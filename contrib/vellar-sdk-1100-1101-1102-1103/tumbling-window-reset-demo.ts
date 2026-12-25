// Example: demonstrate the tumbling spend-window reset across two consecutive
// payment bursts, programmatically rather than as static prose numbers.
//
// Uses the real `predictSpendWindowRefusal` estimate helper
// (src/x402-budget-attributes.ts) to show remaining budget before and after
// a window reset.
//
// Run with: npx tsx tumbling-window-reset-demo.ts

import {
  predictSpendWindowRefusal,
  type SpendWindowAttempt,
} from "../../src/x402-budget-attributes";

const CEILING_STROOPS = 100_000_000n; // 10 XLM
const WINDOW_MS = 60_000; // 1 minute

/** Remaining budget estimate at `now`, given attempts so far — the budget's
 * own cumulative-in-window sum, re-derived here for display purposes
 * (predictSpendWindowRefusal only reports refusal index, not remaining
 * headroom, so this helper composes with it rather than duplicating it). */
function remainingBudget(attempts: readonly SpendWindowAttempt[], now: Date): bigint {
  const windowStart = now.getTime() - WINDOW_MS;
  const spent = attempts
    .filter((a) => a.at.getTime() > windowStart)
    .reduce((sum, a) => sum + a.amount, 0n);
  return CEILING_STROOPS - spent;
}

async function main() {
  const t0 = new Date("2026-01-01T00:00:00.000Z");

  // First burst: four payments of 25 XLM-equivalent stroops each, right at the
  // ceiling — the 4th would push cumulative spend over the limit.
  const burst1: SpendWindowAttempt[] = [
    { amount: 25_000_000n, at: new Date(t0.getTime() + 0) },
    { amount: 25_000_000n, at: new Date(t0.getTime() + 1_000) },
    { amount: 25_000_000n, at: new Date(t0.getTime() + 2_000) },
    { amount: 25_000_000n, at: new Date(t0.getTime() + 3_000) },
    { amount: 10_000_000n, at: new Date(t0.getTime() + 4_000) }, // over the ceiling
  ];

  console.log("Remaining budget before burst 1:", remainingBudget([], t0));
  const refusalIndex1 = predictSpendWindowRefusal(CEILING_STROOPS, WINDOW_MS, burst1);
  console.log(
    refusalIndex1 === -1
      ? "Burst 1: no refusal predicted"
      : `Burst 1: predicted refusal at attempt index ${refusalIndex1}`,
  );
  console.log(
    "Remaining budget after burst 1 (excluding the refused attempt):",
    remainingBudget(burst1.slice(0, refusalIndex1 === -1 ? burst1.length : refusalIndex1), t0),
  );

  // Second burst: after the window has fully rolled over (WINDOW_MS later),
  // the same spend pattern succeeds again because the first burst has aged out.
  const t1 = new Date(t0.getTime() + WINDOW_MS + 1_000);
  const burst2: SpendWindowAttempt[] = [
    { amount: 25_000_000n, at: new Date(t1.getTime() + 0) },
    { amount: 25_000_000n, at: new Date(t1.getTime() + 1_000) },
  ];

  console.log("\nRemaining budget before burst 2 (after window reset):", remainingBudget([], t1));
  const refusalIndex2 = predictSpendWindowRefusal(CEILING_STROOPS, WINDOW_MS, burst2);
  console.log(
    refusalIndex2 === -1
      ? "Burst 2: no refusal predicted (window reset worked)"
      : `Burst 2: predicted refusal at attempt index ${refusalIndex2}`,
  );
  console.log("Remaining budget after burst 2:", remainingBudget(burst2, t1));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
