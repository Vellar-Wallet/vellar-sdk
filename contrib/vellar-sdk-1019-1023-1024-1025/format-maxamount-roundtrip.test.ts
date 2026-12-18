// Cross-function consistency tests (issue #1023): `formatTokenAmount`
// (src/balances.ts) converts base units to a human-readable string and the
// decimals-aware `maxAmount` helper (max-amount.ts, batch helper per #981)
// converts a human-readable amount back to base units. They are inverse
// operations and must agree on rounding at shared sub-unit boundary values,
// or a caller formatting an amount and re-parsing it gets a silently
// different value back. This suite is deliberately distinct from either
// function's isolated tests: it only covers the round-trip contract.
//
// Shared convention under test: format is exact, parse floors toward zero at
// the sub-unit boundary (see both function comments), so format→parse is
// lossless on every bigint and parse of an over-precise string loses its
// residue in a consistent, predictable way.

import { describe, expect, it } from "vitest";
import { formatTokenAmount } from "../../src/balances";
import { maxAmount } from "./max-amount";

describe("formatTokenAmount ↔ maxAmount rounding consistency (#1023)", () => {
  it("round-trips boundary base-unit values exactly through both functions", () => {
    const cases: Array<{ decimals: number; values: bigint[] }> = [
      { decimals: 7, values: [0n, 1n, 9_999_999n, 10_000_000n, 10_000_001n, 123_456_789n] },
      { decimals: 2, values: [0n, 1n, 99n, 100n, 101n] },
      { decimals: 0, values: [0n, 1n, 5n] },
    ];
    for (const { decimals, values } of cases) {
      for (const value of values) {
        expect(maxAmount(formatTokenAmount(value, decimals), decimals), `decimals=${decimals} value=${value}`).toBe(value);
      }
    }
  });

  it("agrees on the spend-controls.md worked example: 0.1 units at 7 decimals is 1_000_000n", () => {
    expect(maxAmount("0.1", 7)).toBe(1_000_000n);
    expect(formatTokenAmount(1_000_000n, 7)).toBe("0.1");
    expect(maxAmount(formatTokenAmount(1_000_000n, 7), 7)).toBe(1_000_000n);
  });

  it("floors predictably when a human amount carries more precision than the asset has", () => {
    expect(maxAmount("1.00000005", 7)).toBe(10_000_000n);
    expect(maxAmount("0.00000009", 7)).toBe(0n);
    expect(maxAmount("5.9", 0)).toBe(5n);
  });

  it("keeps the documented precision loss consistent rather than silently inconsistent", () => {
    for (const text of ["1.00000005", "0.00000009", "5.9"]) {
      const decimals = text === "5.9" ? 0 : 7;
      const parsed = maxAmount(text, decimals);
      const roundTripped = maxAmount(formatTokenAmount(parsed, decimals), decimals);
      expect(roundTripped, `text=${text}`).toBe(parsed);
    }
  });

  it("sits exactly on the sub-unit boundary values that divide evenly", () => {
    expect(maxAmount("0.0000001", 7)).toBe(1n);
    expect(maxAmount("1", 0)).toBe(1n);
    expect(maxAmount("0.1", 2)).toBe(10n);
    expect(maxAmount(formatTokenAmount(1n, 7), 7)).toBe(1n);
    expect(maxAmount(formatTokenAmount(1n, 0), 0)).toBe(1n);
    expect(maxAmount(formatTokenAmount(10n, 2), 2)).toBe(10n);
  });

  it("rejects negative, malformed, and out-of-range inputs consistently with formatTokenAmount", () => {
    expect(() => maxAmount("-1", 7)).toThrow(RangeError);
    expect(() => maxAmount("-0.1", 7)).toThrow(RangeError);
    expect(() => maxAmount("abc", 7)).toThrow(RangeError);
    expect(() => maxAmount("", 7)).toThrow(RangeError);
    expect(() => maxAmount("1.2.3", 7)).toThrow(RangeError);
    expect(() => maxAmount("1", -1)).toThrow(RangeError);
    expect(() => maxAmount("1", 1.5)).toThrow(RangeError);
    expect(() => formatTokenAmount(1n, -1)).toThrow(RangeError);
    expect(() => formatTokenAmount(1n, 1.5)).toThrow(RangeError);
  });
});
