// Telling the MCP payer's two client-side limits apart (#1080).
//
// A payment can be refused, unsigned, by either of two limits that live at
// different layers:
//
//   SDK layer   `max_amount` (per call, supplied by the model) is enforced by
//               vellar-sdk/x402-guards `selectRequirements` and throws the
//               SDK's MaxAmountExceededError.
//   Payer layer the per-asset session ceiling (VELLAR_X402_ASSETS, owned by the
//               operator) is enforced by the payer's ledger and throws
//               SessionCeilingExceededError.
//
// Order in payer.ts `payExclusively`: the guards run first, the ledger second.
// When a price breaks both, MaxAmountExceededError is the one surfaced.
//
// The MCP tool result carries the class name (`formatError` renders
// "<name>: <message>"), so an operator reading output, or a program reading
// a caught error, can tell which limit fired without parsing the message.

import { MaxAmountExceededError } from "vellar-sdk/x402-guards";
import { SessionCeilingExceededError } from "../../packages/mcp-x402-payer/src/errors";

export type LimitRejection =
  | { limit: "sdk-max-amount"; errorName: "MaxAmountExceededError"; required: bigint; maxAmount: bigint; asset: string }
  | {
      limit: "payer-session-ceiling";
      errorName: "SessionCeilingExceededError";
      attempted: bigint;
      spent: bigint;
      ceiling: bigint;
      asset: string;
    };

/** Classify a caught error. `undefined` for anything that is not one of the two limits. */
export function classifyLimitRejection(err: unknown): LimitRejection | undefined {
  if (err instanceof MaxAmountExceededError) {
    return {
      limit: "sdk-max-amount",
      errorName: "MaxAmountExceededError",
      required: err.required,
      maxAmount: err.maxAmount,
      asset: err.asset,
    };
  }
  if (err instanceof SessionCeilingExceededError) {
    return {
      limit: "payer-session-ceiling",
      errorName: "SessionCeilingExceededError",
      attempted: err.attempted,
      spent: err.spent,
      ceiling: err.ceiling,
      asset: err.asset,
    };
  }
  return undefined;
}

/** The prefix x402_pay puts on a refused payment's tool result text. */
export const PAY_FAILURE_PREFIX = "Payment did not complete: ";

/**
 * Classify the text of an x402_pay tool result, for an operator or client that
 * only sees MCP output. Matches on the error NAME `formatError` writes first,
 * never on message wording.
 */
export function classifyPayToolText(text: string): LimitRejection["limit"] | undefined {
  if (!text.startsWith(PAY_FAILURE_PREFIX)) return undefined;
  const name = text.slice(PAY_FAILURE_PREFIX.length).split(":", 1)[0];
  if (name === "MaxAmountExceededError") return "sdk-max-amount";
  if (name === "SessionCeilingExceededError") return "payer-session-ceiling";
  return undefined;
}
