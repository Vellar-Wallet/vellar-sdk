// Distinct error and classification for a shed temporary-store agent key (#1055).
//
// `src/agents-facade.ts` documents `store?: "persistent" | "temporary"` on
// `MintAgentInput`: temporary entries are cheaper on-chain, but Soroban's
// temporary storage is evicted (shed) once its TTL elapses. A
// `createSessionKeySigner` constructed from a shed temporary key would
// otherwise surface as a generic `PaymentRejectedError` or opaque on-chain
// rejection, making it indistinguishable from an explicit revocation or a
// generic settlement failure.
//
// Because external contributor PRs may only modify `contrib/` (CONTRIBUTING.md
// rule 3), this module provides the typed error class, pure classifier, and
// catch-side `X402Client` wrapper so consumers and tests can use it today, and
// maintainers can move `TemporaryAgentKeyShedError` into `src/x402-types.ts`
// and wire the classifier into `src/x402-client.ts` directly.

import {
  PaymentRejectedError,
  type X402Client,
} from "../../src/x402-types";

/**
 * Canonical facilitator / simulation reason codes indicating that a
 * temporary-store agent key was evicted at its storage TTL and is no longer
 * present on the wallet.
 */
export const SHED_TEMPORARY_KEY_REASON_CODES = [
  "temporary_signer_shed",
  "temporary_key_shed",
  "signer_ttl_expired",
  "temporary_entry_expired",
] as const;

export type ShedTemporaryKeyReasonCode = (typeof SHED_TEMPORARY_KEY_REASON_CODES)[number];

export interface TemporaryAgentKeyShedErrorOptions {
  /** The ed25519 public key (`G…`) that was shed, when known. */
  publicKey?: string;
  /** Raw reason/diagnostic returned by the facilitator or RPC simulation. */
  reason?: string;
}

/**
 * Thrown when a `store: "temporary"` agent key has been shed by the wallet at
 * its Soroban temporary-storage TTL and is no longer present on-chain.
 *
 * Distinct from:
 *   - `PaymentRejectedError` for an explicitly revoked key (via `wallet.agents.revoke`)
 *     or an over-budget spending-limit policy refusal;
 *   - `SettlementFailureError` for a generic settlement failure;
 *   - `FeeExceedsMaximumError` for a facilitator fee-ceiling refusal.
 *
 * Nothing reached the chain and no funds moved. A shed temporary entry cannot
 * be revived — callers must mint a fresh agent key with `wallet.agents.mint`.
 */
export class TemporaryAgentKeyShedError extends Error {
  readonly code = "TEMPORARY_AGENT_KEY_SHED" as const;
  readonly retryable = false as const;
  readonly publicKey?: string;
  readonly reason?: string;

  constructor(options: TemporaryAgentKeyShedErrorOptions = {}) {
    const keyLabel = options.publicKey ? ` (${options.publicKey})` : "";
    const detail = options.reason ? ` Cause: ${options.reason}.` : "";
    super(
      `Temporary-store agent key${keyLabel} has been shed by the wallet at its storage TTL ` +
        `and is no longer present on-chain.${detail} ` +
        `A shed temporary key cannot be revived — mint a fresh key with wallet.agents.mint(...) ` +
        `if you still need agent-key access.`,
    );
    this.name = "TemporaryAgentKeyShedError";
    if (options.publicKey !== undefined) this.publicKey = options.publicKey;
    if (options.reason !== undefined) this.reason = options.reason;
  }
}

const REVOKED_KEY_PATTERN = /\b(key\s+revoked|signer[_\s-]*revoked|explicitly\s+revoked)\b/i;
const SETTLEMENT_FAILURE_PATTERN = /\bsettle_exact_stellar_[a-z_]+\b/i;
const SHED_DIAGNOSTIC_PATTERN =
  /\b(temporary[_\s-]+(?:store[_\s-]+)?(?:agent[_\s-]+)?(?:signer|key|entry)[_\s-]+(?:entry[_\s-]+)?(?:(?:was|has[_\s-]+been)[_\s-]+)?(?:shed|evicted|expired|purged|no[_\s-]+longer[_\s-]+present)|signer[_\s-]+shed\b|storage\s+ttl\b.*(?:shed|evicted|expired|no\s+longer\s+present))/i;

function extractDiagnosticText(detail: unknown): string {
  if (typeof detail === "string") return detail;
  if (detail === null || detail === undefined) return "";
  if (typeof detail === "object") {
    const rec = detail as {
      reason?: unknown;
      code?: unknown;
      error?: unknown;
      message?: unknown;
    };
    return [rec.code, rec.error, rec.reason, rec.message]
      .filter((v): v is string => typeof v === "string" && v.length > 0)
      .join(" ");
  }
  return "";
}

/**
 * Return `true` only when a facilitator refusal or RPC simulation diagnostic
 * specifically represents a temporary-store agent key shed at its storage TTL.
 *
 * Deliberately returns `false` for explicit key revocations (`key revoked`),
 * generic settlement failures (`settle_exact_stellar_*`), spending-limit
 * refusals, and fee-ceiling rejections so those error types never collapse
 * into `TemporaryAgentKeyShedError`.
 */
export function looksLikeShedTemporaryKey(detail: unknown): boolean {
  const text = extractDiagnosticText(detail);
  if (!text) return false;

  // Never misclassify an explicit revocation or a generic settlement failure.
  if (REVOKED_KEY_PATTERN.test(text)) return false;
  if (SETTLEMENT_FAILURE_PATTERN.test(text)) return false;

  const lower = text.toLowerCase();
  if (SHED_TEMPORARY_KEY_REASON_CODES.some((code) => lower.includes(code))) {
    return true;
  }
  return SHED_DIAGNOSTIC_PATTERN.test(text);
}

/**
 * Inspect an error thrown by `wallet.x402.fetch` / `createPayment` (or RPC
 * simulation) and convert it into a `TemporaryAgentKeyShedError` when — and
 * only when — it represents a shed temporary-store agent key. All other errors
 * are returned untouched.
 */
export function classifyShedAgentKeyError(err: unknown, publicKey?: string): unknown {
  if (err instanceof TemporaryAgentKeyShedError) return err;

  const reason =
    err instanceof PaymentRejectedError
      ? err.reason ?? err.message
      : err instanceof Error
        ? err.message
        : typeof err === "string"
          ? err
          : undefined;

  if (looksLikeShedTemporaryKey(err) || (reason !== undefined && looksLikeShedTemporaryKey(reason))) {
    return new TemporaryAgentKeyShedError({ publicKey, reason });
  }
  return err;
}

/**
 * Catch-side wrapper around an `X402Client` (`wallet.x402`) that reclassifies
 * shed temporary-store agent-key rejections into `TemporaryAgentKeyShedError`,
 * leaving revoked-key `PaymentRejectedError`s, spending-limit refusals,
 * `FeeExceedsMaximumError`, and settlement failures untouched.
 */
export function withShedAgentKeyClassification(
  client: X402Client,
  opts: { publicKey?: string } = {},
): X402Client {
  return {
    async fetch(url, init) {
      try {
        return await client.fetch(url, init);
      } catch (err) {
        throw classifyShedAgentKeyError(err, opts.publicKey);
      }
    },
    async createPayment(requirements, payOpts) {
      try {
        return await client.createPayment(requirements, payOpts);
      } catch (err) {
        throw classifyShedAgentKeyError(err, opts.publicKey);
      }
    },
  };
}
