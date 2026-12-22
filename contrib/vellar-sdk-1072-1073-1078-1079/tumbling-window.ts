// A client-side ESTIMATE of the on-chain spending-limit policy's tumbling window.
//
// The policy caps cumulative spend per fixed window. When the window elapses,
// spent resets to zero and the next window starts with the next spend — it does
// not slide and does not decay. See website/content/docs/architecture/spending-policies.md
// ("The fixed tumbling window") and website/content/docs/reference/honesty.md.
//
// This is an estimate, never an oracle. It is only as good as the inputs the
// caller supplies (cap, window length, window start, spent so far), and the
// chain is the only thing that decides. A payment this helper says fits can
// still be refused by the policy during the facilitator's re-simulation.
//
// The MCP payer's session ledger (packages/mcp-x402-payer/src/ledger.ts) is a
// different layer again — see mcp-payer-session-vs-onchain.md in this folder.

export class TumblingWindowInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TumblingWindowInputError";
  }
}

export interface TumblingWindowInput {
  /** The policy's cap per window, in the asset's base units. */
  cap: bigint;
  /** Window length in milliseconds. */
  windowMs: number;
  /** When the current window started (epoch ms). Omit if nothing has been spent yet. */
  windowStartMs?: number;
  /** Spent so far inside the window that started at `windowStartMs`. */
  spent: bigint;
  /** The time to evaluate at (epoch ms). */
  nowMs: number;
}

export interface TumblingWindowEstimate {
  /** Spend counted against the window in force at `nowMs`. */
  spent: bigint;
  /** `cap - spent`, floored at zero. */
  remaining: bigint;
  /**
   * Milliseconds until the window in force resets. When the previous window
   * has already elapsed (or none has started), the next window starts with the
   * next spend, so this is the full window length.
   */
  msUntilReset: number;
  /** Epoch ms at which the window in force ends, or undefined if none is open. */
  windowEndsAtMs?: number;
  /** True when the supplied window has elapsed and its spend no longer counts. */
  rolledOver: boolean;
}

function validate(input: TumblingWindowInput): void {
  if (input.cap <= 0n) {
    throw new TumblingWindowInputError(`cap must be greater than zero: got ${input.cap}`);
  }
  if (!Number.isFinite(input.windowMs) || !Number.isInteger(input.windowMs) || input.windowMs <= 0) {
    throw new TumblingWindowInputError(
      `window length must be a positive whole number of milliseconds: got ${input.windowMs}`,
    );
  }
  if (input.spent < 0n) {
    throw new TumblingWindowInputError(`spent must not be negative: got ${input.spent}`);
  }
  if (!Number.isFinite(input.nowMs)) {
    throw new TumblingWindowInputError(`now must be a finite epoch-ms value: got ${input.nowMs}`);
  }
  if (input.windowStartMs !== undefined) {
    if (!Number.isFinite(input.windowStartMs)) {
      throw new TumblingWindowInputError(
        `window start must be a finite epoch-ms value: got ${input.windowStartMs}`,
      );
    }
    if (input.windowStartMs > input.nowMs) {
      throw new TumblingWindowInputError(
        `window start ${new Date(input.windowStartMs).toISOString()} is in the future`,
      );
    }
  } else if (input.spent !== 0n) {
    throw new TumblingWindowInputError("spent is non-zero but no window start was given");
  }
}

/** Estimate remaining budget and time to the next reset at `nowMs`. */
export function estimateTumblingWindow(input: TumblingWindowInput): TumblingWindowEstimate {
  validate(input);
  const { cap, windowMs, windowStartMs, nowMs } = input;

  if (windowStartMs === undefined || nowMs - windowStartMs >= windowMs) {
    return {
      spent: 0n,
      remaining: cap,
      msUntilReset: windowMs,
      rolledOver: windowStartMs !== undefined,
    };
  }

  const spent = input.spent;
  const windowEndsAtMs = windowStartMs + windowMs;
  return {
    spent,
    remaining: cap > spent ? cap - spent : 0n,
    msUntilReset: windowEndsAtMs - nowMs,
    windowEndsAtMs,
    rolledOver: false,
  };
}

/** Would `amount` fit under the estimated on-chain window at `nowMs`? */
export function fitsTumblingWindow(input: TumblingWindowInput, amount: bigint): boolean {
  if (amount < 0n) {
    throw new TumblingWindowInputError(`amount must not be negative: got ${amount}`);
  }
  return amount <= estimateTumblingWindow(input).remaining;
}
