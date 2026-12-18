// Decimals-aware `maxAmount` helper (issue #981): converts a human-readable
// decimal amount into the correct bigint base units for a given asset's
// decimals. The recommended way to construct an x402 `maxAmount` ceiling from
// a human-readable budget — the worked example in
// website/content/docs/buyers/spend-controls.md is 0.1 units at 7 decimals
// becoming 1_000_000n.
//
// This is the batch helper the consistency tests in
// `format-maxamount-roundtrip.test.ts` (issue #1023) round-trip against
// `formatTokenAmount` (src/balances.ts). It lives here until the batch lands
// the helper in the SDK itself; the rounding contract below is the part that
// must not drift.

/**
 * Rounding convention, shared with `formatTokenAmount` in src/balances.ts:
 * base units are exact and neither function ever rounds half-up.
 *
 * - `formatTokenAmount` is lossless — every bigint base-unit amount renders
 *   exactly, with no rounding.
 * - This helper truncates (floors toward zero) any fraction digits beyond the
 *   asset's `decimals`, so a max-amount ceiling never authorizes more than the
 *   caller typed. A string carrying more precision than the asset has is
 *   therefore lowered predictably: "1.00000005" at 7 decimals is 10000000n.
 *
 * Consequence: `maxAmount(formatTokenAmount(x, d), d) === x` for every
 * non-negative bigint `x` and valid `d` — the round-trip is exact — while
 * `maxAmount` of an over-precise string loses its sub-unit residue in a
 * documented, consistent way (re-parsing the formatted result is idempotent).
 * Cross-reference: the `formatTokenAmount` comment in src/balances.ts should
 * link back here (proposed text in this folder's README.md).
 */
export function maxAmount(humanAmount: string | number, decimals: number): bigint {
  if (decimals < 0 || !Number.isInteger(decimals)) {
    throw new RangeError(`decimals must be a non-negative integer, got ${decimals}`);
  }
  const text = typeof humanAmount === "number" ? plainNumberString(humanAmount) : humanAmount.trim();
  if (text.startsWith("-")) {
    throw new RangeError(`maxAmount must not be negative, got ${JSON.stringify(humanAmount)}`);
  }
  const match = /^\+?(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) {
    throw new RangeError(`invalid human-readable amount, got ${JSON.stringify(humanAmount)}`);
  }
  const whole = match[1] as string;
  const fraction = match[2] ?? "";
  const keptFraction = fraction.slice(0, decimals).padEnd(decimals, "0");
  return BigInt(`${whole}${keptFraction}`);
}

function plainNumberString(value: number): string {
  if (!Number.isFinite(value)) {
    throw new RangeError(`maxAmount amount must be finite, got ${value}`);
  }
  return String(value);
}
