// The typed errors of the x402 / agent-key / MCP-payer batch (#1060–#1100), in
// one registry that the docs check (#1085), the doc generator (#1086) and the
// pinned-code test (#1087) all read.
//
// Two of the errors the batch relies on did not exist anywhere in the SDK: an
// auth-entry expiration error and a credential-type error. The signer threw a
// plain `Error` for a non-V1 credential, and nothing named an expired entry.
// They are defined here, on a minimal shared base type with a stable `code`,
// and `proposed/src-batch-errors.patch` moves them into `src/x402-types.ts`.
// `VellarTypedError` stands in for the shared base type tracked in #1084; once
// that lands, point these classes at it and delete the copy below.

import type { xdr } from "@stellar/stellar-sdk";
import { MaxAmountExceededError, X402NotConfiguredError } from "../../src/x402-types";
import { X402SdkVersionError } from "../../packages/mcp-x402-payer/src/version-guard";
import { ERROR_CODES } from "../structured-error-codes";

/** Shared base: every new batch error carries a stable, machine-readable `code`. */
export abstract class VellarTypedError extends Error {
  abstract readonly code: string;
}

/**
 * The auth entry's `signatureExpirationLedger` is behind the current ledger, so
 * the facilitator will refuse it. Nothing was submitted. Sign a fresh payload:
 * resending the same entry can never succeed.
 */
export class AuthEntryExpiredError extends VellarTypedError {
  readonly code = "X402_AUTH_ENTRY_EXPIRED";

  constructor(
    readonly expirationLedger: number,
    readonly currentLedger: number,
  ) {
    super(
      `x402 auth entry expired at ledger ${expirationLedger} (current ledger ${currentLedger}). ` +
        "Sign a fresh payload; a cached entry cannot be resent.",
    );
    this.name = "AuthEntryExpiredError";
  }
}

/**
 * The auth entry is not a V1 `sorobanCredentialsAddress` credential. The x402
 * signer only signs V1 address credentials; source-account credentials are what
 * the facilitator rejects as `invalid_exact_stellar_payload_unsupported_credential_type`.
 */
export class UnsupportedCredentialTypeError extends VellarTypedError {
  readonly code = "X402_UNSUPPORTED_CREDENTIAL_TYPE";

  constructor(readonly credentialType: string) {
    super(`x402 signer expects V1 sorobanCredentialsAddress, got ${credentialType}`);
    this.name = "UnsupportedCredentialTypeError";
  }
}

/** Soroban accepts a signature while the current ledger is <= its expiration ledger. */
export function assertAuthEntryNotExpired(expirationLedger: number, currentLedger: number): void {
  if (currentLedger > expirationLedger) {
    throw new AuthEntryExpiredError(expirationLedger, currentLedger);
  }
}

/** Reject any credential other than V1 `sorobanCredentialsAddress`, before reading its address. */
export function assertV1AddressCredential(entry: xdr.SorobanAuthorizationEntry): void {
  const type = entry.credentials().switch().name;
  if (type !== "sorobanCredentialsAddress") {
    throw new UnsupportedCredentialTypeError(type);
  }
}

/** Where an error class is declared, relative to the repo root. */
export type DeclaredIn =
  | "src/x402-types.ts"
  | "packages/mcp-x402-payer/src/version-guard.ts"
  | "contrib/vellar-sdk-1083-1085-1086-1087/batch-errors.ts";

export interface BatchErrorEntry {
  name: string;
  /** The documented, stable code. Never change one once shipped. */
  code: string;
  declaredIn: DeclaredIn;
  /** Where the error is meant to live once `proposed/` is applied. */
  targetIn: string;
  /** Pinned near the top of error-codes.md (#1087). */
  pinned: boolean;
  /** One line for the generated table: when it is thrown. */
  when: string;
  /** Whether a retry is safe and what has to change first. */
  retry: string;
  /** Builds a representative instance, so generators introspect the real class. */
  make: () => Error;
}

/**
 * Every typed error this batch added or depends on. Adding a batch error means
 * adding an entry here AND an error-codes.md row; the docs check fails otherwise.
 */
export const BATCH_ERRORS: readonly BatchErrorEntry[] = [
  {
    name: "X402NotConfiguredError",
    code: ERROR_CODES.X402NotConfiguredError,
    declaredIn: "src/x402-types.ts",
    targetIn: "src/x402-types.ts",
    pinned: true,
    when: "`wallet.x402` used with no `x402` config, or `createVellarWallet` given a missing or unparseable `rpcUrl`, no smart-account `signer`, or no `simulationSourceAccount`",
    retry: "Yes, after fixing the named config field",
    make: () => new X402NotConfiguredError("wallet.x402 requires a valid `rpcUrl` (got undefined)."),
  },
  {
    name: "MaxAmountExceededError",
    code: ERROR_CODES.MaxAmountExceededError,
    declaredIn: "src/x402-types.ts",
    targetIn: "src/x402-types.ts",
    pinned: true,
    when: "The server asked for more than `maxAmount`. Nothing was signed.",
    retry: "Yes, after raising `maxAmount` or choosing a cheaper resource",
    make: () => new MaxAmountExceededError(2_000_000n, 1_000_000n, "CASSET"),
  },
  {
    name: "AuthEntryExpiredError",
    code: "X402_AUTH_ENTRY_EXPIRED",
    declaredIn: "contrib/vellar-sdk-1083-1085-1086-1087/batch-errors.ts",
    targetIn: "src/x402-types.ts",
    pinned: true,
    when: "The auth entry's `signatureExpirationLedger` is behind the current ledger. Nothing was submitted.",
    retry: "Yes, by signing a fresh payload. Never resend the expired one.",
    make: () => new AuthEntryExpiredError(100, 101),
  },
  {
    name: "UnsupportedCredentialTypeError",
    code: "X402_UNSUPPORTED_CREDENTIAL_TYPE",
    declaredIn: "contrib/vellar-sdk-1083-1085-1086-1087/batch-errors.ts",
    targetIn: "src/x402-types.ts",
    pinned: true,
    when: "The auth entry is not a V1 `sorobanCredentialsAddress` credential, so the signer refuses it. Nothing was signed.",
    retry: "No, the simulation must produce address credentials (use a `simulationSourceAccount` that is not the payer)",
    make: () => new UnsupportedCredentialTypeError("sorobanCredentialsSourceAccount"),
  },
  {
    name: "X402SdkVersionError",
    code: "X402_SDK_VERSION_UNSUPPORTED",
    declaredIn: "packages/mcp-x402-payer/src/version-guard.ts",
    targetIn: "packages/mcp-x402-payer/src/version-guard.ts",
    pinned: false,
    when: "The MCP payer resolved a `vellar-sdk` below the 0.4.0 x402 floor and refused to start",
    retry: "Yes, after upgrading `vellar-sdk`",
    make: () => new X402SdkVersionError("vellar-sdk 0.3.0 is below the x402 minimum 0.4.0."),
  },
];

export type CodeSource = "instance" | "registry";

/**
 * Read an error's stable code. The `code` field on the instance wins (the shared
 * base type); errors that predate it fall back to the batch registry by name.
 */
export function codeOf(err: unknown): { code: string; source: CodeSource } | undefined {
  if (!(err instanceof Error)) return undefined;
  const own = (err as { code?: unknown }).code;
  if (typeof own === "string" && own.length > 0) return { code: own, source: "instance" };
  const entry = BATCH_ERRORS.find((e) => e.name === err.name);
  return entry ? { code: entry.code, source: "registry" } : undefined;
}
