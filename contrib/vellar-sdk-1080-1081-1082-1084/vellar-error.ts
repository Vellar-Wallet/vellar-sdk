// Shared base for the typed errors introduced in this batch (#1084).
//
// The existing convention, set by WalletApiError (src/http-backend.ts) and
// MainnetConfigError (src/config.ts), is: extend Error, set `name` to the class
// name, and carry a `readonly code` that callers branch on instead of matching
// message text. VellarError makes that convention one class instead of a
// pattern every error repeats by hand, and makes `code` mandatory.
//
// Codes are SCREAMING_SNAKE_CASE with a category prefix, the scheme the typed
// error catalog already uses (contrib/structured-error-codes.ts, #460 / #747).
// A code is stable API: once released it never changes.

/** Shape every error in this batch conforms to. */
export interface VellarErrorShape {
  /** The class name, so `err.name` survives minification-free logging and `formatError`. */
  readonly name: string;
  /** Stable, machine-readable code. Never derived from the message. */
  readonly code: string;
  readonly message: string;
}

/** SCREAMING_SNAKE_CASE with at least one underscore-separated category prefix. */
export const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;

/**
 * Base class for every new typed error in this batch.
 *
 * Subclasses pass their code to `super` and must not set `name` themselves: it
 * is taken from the concrete constructor, so a subclass cannot forget it or get
 * it wrong.
 *
 * ```ts
 * export class SessionCeilingExceededError extends VellarError {
 *   constructor(readonly asset: string) {
 *     super("PAYER_SESSION_CEILING_EXCEEDED", `ceiling exceeded for ${asset}`);
 *   }
 * }
 * ```
 */
export abstract class VellarError extends Error implements VellarErrorShape {
  readonly code: string;

  protected constructor(code: string, message: string) {
    super(message);
    if (!ERROR_CODE_PATTERN.test(code)) throw new InvalidErrorCodeError(code);
    this.code = code;
    this.name = new.target.name;
  }
}

/** True for any error carrying the shared shape, including one from another copy of this module. */
export function isVellarErrorShape(value: unknown): value is VellarErrorShape {
  if (!(value instanceof Error)) return false;
  const code = (value as { code?: unknown }).code;
  return (
    typeof code === "string" &&
    ERROR_CODE_PATTERN.test(code) &&
    value.name === value.constructor.name &&
    value.name !== "Error"
  );
}

/** A code that does not follow {@link ERROR_CODE_PATTERN}. A bug in the error class, not in the caller. */
export class InvalidErrorCodeError extends VellarError {
  constructor(readonly invalidCode: string) {
    super(
      "CONFIG_INVALID_ERROR_CODE",
      `Error code ${JSON.stringify(invalidCode)} is not SCREAMING_SNAKE_CASE with a category ` +
        'prefix (e.g. "PAYMENT_MAX_AMOUNT_EXCEEDED").',
    );
  }
}
