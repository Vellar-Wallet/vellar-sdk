// x402 client — domain types (no network / no stellar-sdk imports here).
//
// x402 is the HTTP-402 payment protocol: a resource server answers an unpaid
// request with 402 + payment requirements; the client builds a signed payment
// and retries. On Stellar, a hosted facilitator verifies + settles a SEP-41
// transfer authorized by a Soroban auth entry. Vellar pays as a smart account
// (C-address) whose ed25519 session key (or passkey) signs a V1 auth entry —
// with an on-chain spending-limit policy enforcing the budget at __check_auth
// time. See docs/design-x402-sdk-client.md and technical-doc.md §17.

import type { Network } from "./types";

/**
 * Payment requirements for one accepted payment option, as carried in a 402
 * response's `PAYMENT-REQUIRED` header (x402 v2). Amounts are the token's base
 * units, as a decimal string (i128 range preserved).
 */
export interface PaymentRequirements {
  scheme: string; // "exact"
  network: string; // CAIP-2, e.g. "stellar:testnet"
  /** The SEP-41 token contract (SAC) the payment must be made in. */
  asset: string;
  /** Amount to pay, in the asset's base units, as a decimal string. */
  amount: string;
  /** Recipient (the resource server's payee). */
  payTo: string;
  maxTimeoutSeconds?: number;
  extra?: Record<string, unknown>;
}

/**
 * The decoded x402 payment challenge (the 402 body / `PAYMENT-REQUIRED` header).
 */
export interface PaymentRequired {
  x402Version: number;
  error?: string;
  accepts: PaymentRequirements[];
  resource?: { url: string; description?: string; mimeType?: string };
}

/**
 * A Vellar smart-account x402 signer. Produces V1 (`sorobanCredentialsAddress`)
 * auth-entry signatures that a Vellar wallet's `__check_auth` accepts — i.e. the
 * smart-wallet signature map, NOT a classic `{public_key, signature}` credential.
 * Structural: callers may supply their own; the SDK ships `createSessionKeySigner`
 * (agent) and `createPasskeyX402Signer` (human).
 */
export interface SmartAccountX402Signer {
  /** The C-address that pays — the auth-entry credential address. */
  readonly address: string;
  /**
   * Sign one V1 auth entry for `address`, returning the signed entry (base64
   * XDR of `xdr.SorobanAuthorizationEntry`). Sets the signature-expiration
   * ledger and produces the smart-wallet signature map, keeping V1 credentials.
   */
  signAuthEntry(
    entryXdr: string,
    opts: { networkPassphrase: string; expirationLedger: number },
  ): Promise<string>;
}

/** Options for building/signing a single payment (shared by fetch + createPayment). */
export interface X402PayOptions {
  /**
   * Hard ceiling in the asset's base units. The client refuses to SIGN a payment
   * whose required amount exceeds this. NOTE: a client-side guard against an
   * over-charging server — NOT the budget. The durable budget is the on-chain
   * spending-limit policy attached to the signing key.
   */
  maxAmount: bigint;
  /** If set, only pay for these asset (SAC) ids; a 402 asking for anything else
   * is rejected without signing. Default: accept whatever asset the server asks. */
  allowedAssets?: string[];
}

export interface X402FetchInit extends X402PayOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: BodyInit | null;
  /** Passed through to the underlying fetch (signal, credentials, …). */
  requestInit?: Omit<RequestInit, "method" | "headers" | "body">;
}

/** A signed, ready-to-send payment payload (the `PAYMENT-SIGNATURE` header value). */
export interface SignedPayment {
  /** Base64 value for the `PAYMENT-SIGNATURE` request header. */
  header: string;
  /** The requirements this payment satisfies. */
  requirements: PaymentRequirements;
  /** Amount that will be paid (base units). */
  amount: bigint;
}

/** Settlement details, present when a payment was actually made. */
export interface X402Settlement {
  /** On-chain settlement transaction hash. */
  transaction: string;
  /** The payer C-address. */
  payer: string;
  asset: string;
  amount: bigint;
  network: Network;
}

export interface X402Response {
  /** The unlocked resource response (2xx), or the original if no payment was needed. */
  response: Response;
  /** True when a payment was made to unlock the resource. */
  paid: boolean;
  /** Present when `paid` — the on-chain settlement. */
  settlement?: X402Settlement;
}

/** The public x402 facade on the wallet handle. */
export interface X402Client {
  /**
   * Fetch a resource, transparently paying an x402 (HTTP 402) challenge. On 402:
   * decode requirements → build + sign the SEP-41 transfer as a V1 auth entry →
   * retry with the `PAYMENT-SIGNATURE` header → return the unlocked response +
   * settlement. Never pays above `init.maxAmount`.
   *
   * Pre-settlement rejection guarantee: a payment the facilitator refuses at
   * verify — including one whose re-simulation fails because the on-chain
   * spending-limit policy would exceed its tumbling-window cap — throws
   * `PaymentRejectedError` BEFORE settlement is read or attempted. No
   * settlement object and no transaction hash are ever produced for such a
   * rejection; nothing reached the chain. See
   * website/content/docs/x402.md ("Re-simulation, not signature validation").
   */
  fetch(url: string, init: X402FetchInit): Promise<X402Response>;
  /**
   * Lower-level: sign a payment for already-decoded requirements without sending
   * it. For callers managing their own transport.
   */
  createPayment(
    requirements: PaymentRequirements,
    opts: X402PayOptions,
  ): Promise<SignedPayment>;
}

// ── errors ───────────────────────────────────────────────────────────────────

/** `wallet.x402` used without x402 config in `createVellarWallet`. */
export class X402NotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "X402NotConfiguredError";
  }
}

/**
 * Guard: x402 needs a parseable RPC URL. Without this, an empty or malformed
 * `rpcUrl` slipped through construction and only failed later, deep inside
 * `@stellar/stellar-sdk` (`new rpc.Server("")` → raw `TypeError: Invalid URL`)
 * — far from the misconfiguration that caused it. Runs at `createVellarWallet`
 * construction AND on every `createX402Client` call, so a config object
 * mutated after construction still fails with the clear error.
 */
export function assertValidX402RpcUrl(rpcUrl: string | undefined): asserts rpcUrl is string {
  let valid = false;
  if (typeof rpcUrl === "string" && rpcUrl.length > 0) {
    try {
      new URL(rpcUrl);
      valid = true;
    } catch {
      valid = false;
    }
  }
  if (!valid) {
    const got = rpcUrl === undefined ? "undefined" : JSON.stringify(rpcUrl);
    throw new X402NotConfiguredError(
      `wallet.x402 requires a valid \`rpcUrl\` (got ${got}). Pass it as \`x402.rpcUrl\` ` +
        "(or top-level `rpcUrl`) in createVellarWallet, e.g. " +
        '"https://soroban-testnet.stellar.org" for testnet.',
    );
  }
}

/**
 * Guard: `wallet.x402` is the SMART-ACCOUNT path, so its config must carry the
 * smart-account-specific pieces — a `signer` (`createSessionKeySigner` or
 * `createPasskeyX402Signer`) and a `simulationSourceAccount`.
 *
 * NO-SILENT-FALLBACK GUARANTEE: a config missing either piece fails HERE with
 * `X402NotConfiguredError` — it never degrades into a classic-keypair-style
 * signature. The classic `G...` path (facilitator `examples/buyer-classic.mjs`)
 * is a different flow this SDK does not implement, so there is nothing to fall
 * back to: `x402-signer.ts` signs only V1 (`sorobanCredentialsAddress`) auth
 * entries (its payload-hash core rejects any other credential type outright)
 * and its ed25519 `Keypair` is used solely to sign those auth-entry payload
 * hashes — there is no latent classic transaction-signing path a
 * misconfiguration could reach. Runs at `createVellarWallet` construction and
 * again on every `createX402Client` call, matching {@link assertValidX402RpcUrl}.
 */
export function assertValidX402SmartAccountConfig(config: {
  signer?: unknown;
  simulationSourceAccount?: unknown;
}): void {
  const signer = config.signer as Partial<SmartAccountX402Signer> | undefined;
  if (
    !signer ||
    typeof signer.address !== "string" ||
    signer.address.length === 0 ||
    typeof signer.signAuthEntry !== "function"
  ) {
    throw new X402NotConfiguredError(
      "wallet.x402 requires a smart-account `signer` (`createSessionKeySigner` or " +
        "`createPasskeyX402Signer`) in `x402` config. There is no classic-keypair " +
        "fallback: a config without a smart-account signer fails here rather than " +
        "ever producing a classic-style signature.",
    );
  }
  const source = config.simulationSourceAccount;
  if (typeof source !== "string" || source.length === 0) {
    throw new X402NotConfiguredError(
      "wallet.x402 requires `x402.simulationSourceAccount` (a funded classic G-account " +
        "used only as the simulation source). There is no classic-keypair fallback: a " +
        "config missing the smart-account pieces fails here rather than ever producing " +
        "a classic-style signature.",
    );
  }
}

/** The server asked for more than the caller's `maxAmount`. No payment was signed. */
export class MaxAmountExceededError extends Error {
  constructor(
    readonly required: bigint,
    readonly maxAmount: bigint,
    readonly asset: string,
  ) {
    super(
      `x402 payment of ${required} (${asset}) exceeds maxAmount ${maxAmount}; refusing to sign.`,
    );
    this.name = "MaxAmountExceededError";
  }
}

/** The server asked for an asset not in `allowedAssets`. No payment was signed. */
export class DisallowedAssetError extends Error {
  constructor(
    readonly asset: string,
    readonly allowedAssets: string[],
  ) {
    super(`x402 requested asset ${asset} is not in allowedAssets [${allowedAssets.join(", ")}].`);
    this.name = "DisallowedAssetError";
  }
}

/** The 402 offered no payment option this client can satisfy (network/scheme/asset). */
export class NoUsablePaymentOptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoUsablePaymentOptionError";
  }
}

/** The facilitator rejected the payment at verify time (e.g. over-budget → the
 * on-chain policy blocked it). Carries the facilitator's reason. */
export class PaymentRejectedError extends Error {
  constructor(
    message: string,
    readonly reason?: string,
  ) {
    super(message);
    this.name = "PaymentRejectedError";
  }
}

/** A payment requirement from the server was malformed (e.g. a non-integer or
 * negative `amount`). No payment was signed. */
export class InvalidRequirementsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidRequirementsError";
  }
}

/**
 * The facilitator rejected the payment because the bid exceeds its configured
 * `MAX_TX_FEE_STROOPS` ceiling (default 500,000 stroops). Surfaced distinctly
 * from a generic settlement failure so a caller can programmatically suggest
 * raising `MAX_TX_FEE_STROOPS` (or lowering the bid). `ceilingStroops` carries
 * the facilitator-reported ceiling when present in the error response.
 */
export class FeeExceedsMaximumError extends Error {
  constructor(
    message: string,
    readonly ceilingStroops?: number,
  ) {
    super(message);
    this.name = "FeeExceedsMaximumError";
  }
}

// ── discovery fallback ───────────────────────────────────────────────────────

/**
 * Options for the discovery helper that transparently falls back to
 * client-side `ownerVerified` filtering when the server-side `verified_only`
 * filter is unavailable (`verified_only_unavailable`).
 */
export interface DiscoveryVerifiedFallbackOptions {
  /**
   * Opt in to the automatic fallback: on `verified_only_unavailable`, retry the
   * same query without the filter and filter results client-side on
   * `ownerVerified`. When false/omitted the error is surfaced directly.
   */
  fallbackToOwnerVerified?: boolean;
}

// ── CAP-15 structural conditions ─────────────────────────────────────────────

/** The four CAP-15 fee-bump structural conditions the explorer classifier checks. */
export interface Cap15StructuralConditions {
  /** The authorizer is not the operation source. */
  authorizerNotOperationSource: boolean;
  /** The authorizer is not the transaction source. */
  authorizerNotTransactionSource: boolean;
  /** The authorizer is not the fee-bump fee source. */
  authorizerNotFeeBumpFeeSource: boolean;
  /** The transaction is a fee-bump transaction wrapping the payment. */
  isFeeBumpTransaction: boolean;
}

/** Itemized result of evaluating a transaction envelope against the four
 * CAP-15 structural conditions (mirrors the explorer v2 classification heuristic). */
export interface Cap15StructuralCheckResult {
  /** True only when all four conditions pass. */
  allPass: boolean;
  /** Per-condition pass/fail detail. */
  conditions: Cap15StructuralConditions;
  /** Names of the conditions that failed (empty when `allPass`). */
  failed: (keyof Cap15StructuralConditions)[];
}

// ── catalog entry verification ───────────────────────────────────────────────

/**
 * The three documented triggers that make a catalog entry's URL structurally
 * unverifiable — i.e. it can never be verified, no matter how many times or how
 * long the discovery client retries. Mirrors the `unverifiableEntries` count in
 * website/content/docs/operators/limits.md.
 *
 * - `http-scheme`: a plaintext `http:` URL (no TLS to verify against).
 * - `loopback-host`: a loopback host (`localhost`, `127.0.0.0/8`, `::1`).
 * - `route-template`: a URL containing a route template placeholder (e.g.
 *   `{id}`, `:id`, `<id>`), which is not a concrete resource address.
 */
export type CatalogEntryUnverifiableReason = "http-scheme" | "loopback-host" | "route-template";

/**
 * A discovered catalog entry whose URL can structurally never be verified. This
 * is a permanent condition for the individual resource (as opposed to a
 * transient network failure), so callers should not retry it.
 */
export class CatalogEntryUnverifiableError extends Error {
  constructor(
    readonly url: string,
    readonly reason: CatalogEntryUnverifiableReason,
  ) {
    super(
      `catalog entry URL ${JSON.stringify(url)} can never be verified (${reason}); ` +
        "it is counted under unverifiableEntries and should not be retried.",
    );
    this.name = "CatalogEntryUnverifiableError";
  }
}

/** Result of {@link classifyCatalogEntryUrl}: either verifiable, or the reason it never can be. */
export type CatalogEntryUrlClassification =
  | { verifiable: true }
  | { verifiable: false; reason: CatalogEntryUnverifiableReason };

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** True for `localhost`, `127.0.0.0/8`, and `::1` (with or without brackets). */
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (LOOPBACK_HOSTNAMES.has(host)) return true;
  // 127.0.0.0/8 — any 127.x.y.z address is loopback.
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  return false;
}

/** True when the URL carries a route-template placeholder rather than a concrete path. */
function hasRouteTemplate(url: string): boolean {
  // `{id}` / `{id:uuid}` style, `:id` path segment style, and `<id>` style.
  return /\{[^}]+\}/.test(url) || /(^|\/):[A-Za-z_][A-Za-z0-9_]*/.test(url) || /<[^>]+>/.test(url);
}

/**
 * Classify a discovered catalog entry URL against the three documented triggers
 * for a structurally-unverifiable entry (http scheme, loopback host, route
 * template). Pure and side-effect free; the discovery client uses this to raise
 * {@link CatalogEntryUnverifiableError} for a specific resource.
 *
 * A URL that fails to parse is treated as `route-template` (it is not a concrete
 * verifiable address).
 */
export function classifyCatalogEntryUrl(url: string): CatalogEntryUrlClassification {
  if (hasRouteTemplate(url)) return { verifiable: false, reason: "route-template" };

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { verifiable: false, reason: "route-template" };
  }

  if (parsed.protocol === "http:") return { verifiable: false, reason: "http-scheme" };
  if (isLoopbackHost(parsed.hostname)) return { verifiable: false, reason: "loopback-host" };

  return { verifiable: true };
}
