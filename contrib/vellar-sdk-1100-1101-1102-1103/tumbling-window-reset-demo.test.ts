import { describe, expect, it } from "vitest";
import { predictSpendWindowRefusal, type SpendWindowAttempt } from "../../src/x402-budget-attributes";

const CEILING_STROOPS = 100_000_000n;
const WINDOW_MS = 60_000;

describe("tumbling spend window reset (#1102)", () => {
  const t0 = new Date("2026-01-01T00:00:00.000Z");

  it("predicts a refusal once cumulative spend in the window exceeds the ceiling", () => {
    const burst: SpendWindowAttempt[] = [
      { amount: 25_000_000n, at: new Date(t0.getTime() + 0) },
      { amount: 25_000_000n, at: new Date(t0.getTime() + 1_000) },
      { amount: 25_000_000n, at: new Date(t0.getTime() + 2_000) },
      { amount: 25_000_000n, at: new Date(t0.getTime() + 3_000) },
      { amount: 10_000_000n, at: new Date(t0.getTime() + 4_000) },
    ];

    expect(predictSpendWindowRefusal(CEILING_STROOPS, WINDOW_MS, burst)).toBe(4);
  });

  it("the same spend pattern after a full window reset predicts no refusal", () => {
    const t1 = new Date(t0.getTime() + WINDOW_MS + 1_000);
    const burst: SpendWindowAttempt[] = [
      { amount: 25_000_000n, at: new Date(t1.getTime() + 0) },
      { amount: 25_000_000n, at: new Date(t1.getTime() + 1_000) },
    ];

    expect(predictSpendWindowRefusal(CEILING_STROOPS, WINDOW_MS, burst)).toBe(-1);
  });

  it("two bursts straddling a reset are each evaluated independently", () => {
    // Each call starts fresh (predictSpendWindowRefusal takes the whole
    // attempt list it's given); a caller must track prior spend itself across
    // calls, which is exactly why this is documented as an ESTIMATE helper.
    const burst1: SpendWindowAttempt[] = [{ amount: 90_000_000n, at: t0 }];
    const t1 = new Date(t0.getTime() + WINDOW_MS + 1_000);
    const burst2: SpendWindowAttempt[] = [{ amount: 90_000_000n, at: t1 }];

    expect(predictSpendWindowRefusal(CEILING_STROOPS, WINDOW_MS, burst1)).toBe(-1);
    expect(predictSpendWindowRefusal(CEILING_STROOPS, WINDOW_MS, burst2)).toBe(-1);
  });
});
