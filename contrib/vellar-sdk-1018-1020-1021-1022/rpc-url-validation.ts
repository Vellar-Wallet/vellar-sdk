// Construction-time `rpcUrl` validation for createRpcBalanceReader (issue
// #1020), mirroring the fail-fast guard x402 already has
// (`assertValidX402RpcUrl` -> `X402NotConfiguredError`).
//
// Today a malformed `rpcUrl` does fail at construction, but with whatever
// `@stellar/stellar-sdk` happens to throw, and the message is unrelated to the
// misconfiguration:
//
//   ""                      -> TypeError: Invalid URL
//   "not a url"             -> TypeError: Invalid URL
//   "https://"              -> TypeError: Invalid URL
//   "localhost:8000"        -> Error: Cannot connect to insecure Soroban RPC server ...
//   "ftp://rpc.example.com" -> Error: Cannot connect to insecure Soroban RPC server ...
//
// (the last two parse as a non-http scheme, so the "insecure server" message
// points at the wrong problem). This module turns every one of those into a
// single named `InvalidRpcUrlError` that says what was wrong and what to pass.
//
// The set of URLs rejected is unchanged: this only replaces the error. See
// proposed/src-balances-rpc.patch for folding it into src/balances-rpc.ts, at
// which point `createValidatedRpcBalanceReader` is no longer needed.

import { createRpcBalanceReader, type RpcBalanceReaderOptions } from "../../src/balances-rpc";
import type { BalanceReader } from "../../src/balances";

export type InvalidRpcUrlReason =
  | "not-a-string"
  | "empty"
  | "unparseable"
  | "unsupported-protocol"
  | "insecure-protocol";

/** `createRpcBalanceReader` was given an `rpcUrl` it cannot use. */
export class InvalidRpcUrlError extends Error {
  /** Why the value was rejected. */
  readonly reason: InvalidRpcUrlReason;

  constructor(message: string, reason: InvalidRpcUrlReason) {
    super(message);
    this.name = "InvalidRpcUrlError";
    this.reason = reason;
  }
}

/** Never echo credentials embedded in a URL (`https://user:pass@host`) into an error. */
function describeValue(value: unknown): string {
  if (value === undefined) return "undefined";
  if (typeof value !== "string") return `${typeof value}`;
  const redacted = value.replace(/\/\/[^/@\s]*@/, "//***@");
  return JSON.stringify(redacted.length > 100 ? `${redacted.slice(0, 100)}...` : redacted);
}

const HINT = 'Pass the Soroban RPC endpoint as `rpcUrl`, e.g. "https://soroban-testnet.stellar.org" for testnet.';

/**
 * Throws {@link InvalidRpcUrlError} unless `rpcUrl` is a non-empty string that
 * parses as an `https:` URL. `http:` is rejected because the reader does not
 * enable `allowHttp`: `@stellar/stellar-sdk` would refuse it anyway, so this
 * only makes that refusal clear and named.
 */
export function assertValidRpcUrl(rpcUrl: unknown): asserts rpcUrl is string {
  const got = describeValue(rpcUrl);
  if (typeof rpcUrl !== "string") {
    throw new InvalidRpcUrlError(`createRpcBalanceReader requires a string \`rpcUrl\` (got ${got}). ${HINT}`, "not-a-string");
  }
  if (rpcUrl.trim().length === 0) {
    throw new InvalidRpcUrlError(`createRpcBalanceReader requires a non-empty \`rpcUrl\` (got ${got}). ${HINT}`, "empty");
  }
  let parsed: URL;
  try {
    parsed = new URL(rpcUrl);
  } catch {
    throw new InvalidRpcUrlError(`createRpcBalanceReader requires a parseable \`rpcUrl\` (got ${got}). ${HINT}`, "unparseable");
  }
  if (parsed.protocol === "http:") {
    throw new InvalidRpcUrlError(
      `createRpcBalanceReader requires an https \`rpcUrl\` (got ${got}); plain http is not enabled. ${HINT}`,
      "insecure-protocol",
    );
  }
  if (parsed.protocol !== "https:") {
    throw new InvalidRpcUrlError(
      `createRpcBalanceReader requires an https \`rpcUrl\` (got ${got}, protocol ${JSON.stringify(parsed.protocol)}). ${HINT}`,
      "unsupported-protocol",
    );
  }
}

/**
 * `createRpcBalanceReader` with fail-fast `rpcUrl` validation: a malformed URL
 * throws {@link InvalidRpcUrlError} here, at construction, instead of an
 * unrelated `TypeError: Invalid URL` from inside `@stellar/stellar-sdk` (or
 * worse, surfacing on the first balance query once the dependency is changed
 * to parse lazily).
 */
export function createValidatedRpcBalanceReader(options: RpcBalanceReaderOptions): BalanceReader {
  assertValidRpcUrl(options?.rpcUrl);
  return createRpcBalanceReader(options);
}
