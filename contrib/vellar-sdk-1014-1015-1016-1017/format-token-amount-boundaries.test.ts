// formatTokenAmount boundary tests for issues #1014 (exactly zero) and #1015
// (zero-decimals assets).
//
// The real signature is `formatTokenAmount(amount: bigint, decimals: number)`.
// There is no separate "asset configuration" parameter: an asset's config is a
// `TokenInfo` ({ symbol, contractId, decimals }), and callers pass its
// `decimals` field. The zero-decimals tests below build a `TokenInfo` with
// `decimals: 0` and format through `token.decimals`, which is how
// getBalances() results are rendered in practice.

import { describe, expect, it } from "vitest";
import { formatTokenAmount, type TokenInfo } from "../../src/balances";

const XLM: TokenInfo = { symbol: "XLM", contractId: "CNATIVE", decimals: 7 };
const WHOLE_UNIT_TOKEN: TokenInfo = { symbol: "TICKET", contractId: "CTICKET", decimals: 0 };

// Grammar of every formatTokenAmount output: optional sign, whole part with no
// leading zeros, optional fractional part with no trailing zeros.
const WELL_FORMED = /^-?(0|[1-9]\d*)(\.\d*[1-9])?$/;

describe("formatTokenAmount with exactly 0n (#1014)", () => {
  it("renders zero as the bare string \"0\" at the seven-decimal default", () => {
    const out = formatTokenAmount(0n, XLM.decimals);
    expect(out).toBe("0");
    expect(out.length).toBeGreaterThan(0);
    expect(out).toMatch(WELL_FORMED);
  });

  it("renders zero as \"0\" for every decimals value, with no padding or sign", () => {
    for (const decimals of [0, 1, 2, 6, 7, 8, 18, 38]) {
      const out = formatTokenAmount(0n, decimals);
      expect(out, `decimals=${decimals}`).toBe("0");
      expect(out).not.toContain(".");
      expect(out).not.toContain("-");
    }
  });

  it("treats -0n the same as 0n (bigint has no negative zero)", () => {
    expect(formatTokenAmount(-0n, XLM.decimals)).toBe("0");
  });

  it("is consistent with non-zero formatting: zero is the whole-number case with whole = 0", () => {
    // A whole-number non-zero amount drops the fraction entirely, exactly as
    // zero does — zero is not a special-cased string like "0.0000000".
    expect(formatTokenAmount(10_000_000n, XLM.decimals)).toBe("1");
    expect(formatTokenAmount(0n, XLM.decimals)).toBe("0");

    // The smallest representable units either side of zero keep the "0" whole
    // part that the zero output uses.
    expect(formatTokenAmount(1n, XLM.decimals)).toBe("0.0000001");
    expect(formatTokenAmount(-1n, XLM.decimals)).toBe("-0.0000001");

    for (const amount of [0n, 1n, -1n, 10_000_000n, 12_345_000n]) {
      expect(formatTokenAmount(amount, XLM.decimals)).toMatch(WELL_FORMED);
    }
  });

  it("still validates decimals when the amount is zero", () => {
    expect(() => formatTokenAmount(0n, -1)).toThrow(RangeError);
    expect(() => formatTokenAmount(0n, 1.5)).toThrow(RangeError);
  });
});

describe("formatTokenAmount with a zero-decimals asset (#1015)", () => {
  it("formats a whole-number amount with no decimal point or fractional digits", () => {
    const out = formatTokenAmount(42n, WHOLE_UNIT_TOKEN.decimals);
    expect(out).toBe("42");
    expect(out).not.toContain(".");
  });

  it("formats 1 and 0 base units as plain integers", () => {
    expect(formatTokenAmount(1n, WHOLE_UNIT_TOKEN.decimals)).toBe("1");
    expect(formatTokenAmount(0n, WHOLE_UNIT_TOKEN.decimals)).toBe("0");
  });

  it("keeps trailing zeros of the integer itself (they are not fractional zeros)", () => {
    expect(formatTokenAmount(1_000_000n, WHOLE_UNIT_TOKEN.decimals)).toBe("1000000");
  });

  it("formats a negative whole-number amount with only a sign added", () => {
    expect(formatTokenAmount(-42n, WHOLE_UNIT_TOKEN.decimals)).toBe("-42");
  });

  it("does not round or truncate a large amount (i128 max)", () => {
    // Soroban token balances are i128; this is the largest one the chain can
    // return. Any Number round-trip would lose the low digits.
    const I128_MAX = (1n << 127n) - 1n;
    const out = formatTokenAmount(I128_MAX, WHOLE_UNIT_TOKEN.decimals);
    expect(out).toBe("170141183460469231731687303715884105727");
    expect(out).toBe(I128_MAX.toString());
    expect(out).not.toContain(".");
    expect(out).not.toMatch(/e/i);
    expect(BigInt(out)).toBe(I128_MAX);
  });

  it("does not round a large amount just above Number.MAX_SAFE_INTEGER", () => {
    const big = BigInt(Number.MAX_SAFE_INTEGER) + 2n; // 9007199254740993, not a double
    expect(formatTokenAmount(big, WHOLE_UNIT_TOKEN.decimals)).toBe("9007199254740993");
  });

  it("matches the seven-decimal default when the amount is a whole number of tokens", () => {
    // Same human value, two asset configs: 42 whole tokens.
    expect(formatTokenAmount(42n, WHOLE_UNIT_TOKEN.decimals)).toBe(
      formatTokenAmount(42n * 10n ** BigInt(XLM.decimals), XLM.decimals),
    );
  });
});
