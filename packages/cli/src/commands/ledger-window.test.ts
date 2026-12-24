import { describe, expect, it } from "vitest";
import { estimateTumblingWindowRemaining } from "./ledger-window.js";

const AGENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN";

describe("ledger-window estimate", () => {
  it("reports a full remaining budget immediately after a window reset", () => {
    const estimate = estimateTumblingWindowRemaining({
      agent: AGENT,
      ceilingStroops: 50_000_000n,
      windowMs: 60_000,
      spentStroops: 10_000_000n,
      windowStartMs: 0,
      nowMs: 60_000,
    });
    expect(estimate.remainingStroops).toBe(50_000_000n);
    expect(estimate.spentStroops).toBe(0n);
    expect(estimate.estimateOnly).toBe(true);
  });

  it("reports a reduced remaining budget partway through a window", () => {
    const estimate = estimateTumblingWindowRemaining({
      agent: AGENT,
      ceilingStroops: 50_000_000n,
      windowMs: 60_000,
      spentStroops: 12_000_000n,
      windowStartMs: 0,
      nowMs: 15_000,
    });
    expect(estimate.remainingStroops).toBe(38_000_000n);
  });
});
