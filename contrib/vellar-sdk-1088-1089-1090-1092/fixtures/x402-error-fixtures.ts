// CANONICAL SOURCE for x402 and agent-key failure-mode test fixtures (#1092).
//
// Every documented error condition on x402.md, buyers/spend-controls.md and
// advanced.md has exactly one entry here: the mocked x402 requirement the
// resource server challenges with, the mocked facilitator response to the paid
// retry, the wallet config, and the typed error the real SDK must produce.
// Page-specific contract tests filter this list by `page` and run each entry
// through ../harness.ts; they do not hand-roll mocks of their own.
//
// Adding a documented condition: add an entry whose `covers` names it as
// "<page>::<label>" (see ../doc-conditions.ts for how labels are derived).
// fixture-coverage.test.ts fails until every documented condition is covered.

import { C_ADDRESS, b64, requirements } from "../../../src/x402-test-fixtures";
import {
  DisallowedAssetError,
  InvalidRequirementsError,
  MaxAmountExceededError,
  NoUsablePaymentOptionError,
  PaymentRejectedError,
  X402NotConfiguredError,
  type PaymentRequirements,
} from "../../../src/x402-types";
import { WalletNotReadyError } from "../../../src/client";

export type DocPage = "x402.md" | "buyers/spend-controls.md" | "advanced.md";

export const DOC_PAGES: readonly DocPage[] = ["x402.md", "buyers/spend-controls.md", "advanced.md"];

/** The ledger the mocked RPC reports as latest, and the offset the wallet is built with. */
export const LATEST_LEDGER = 1_000_000;
export const EXPIRATION_LEDGER_OFFSET = 12;

export type ErrorClass = abstract new (...args: never[]) => Error;

/** Which real SDK entry point the fixture drives. */
export type FixturePath =
  /** `createVellarWallet(...)` itself. */
  | "construct"
  /** `wallet.x402.fetch(url, options)` on a constructed wallet. */
  | "x402.fetch"
  /** `wallet.pay(...)` on a constructed, never-connected wallet. */
  | "pay";

/** The facilitator's answer to the paid retry, as the resource server relays it. */
export interface FacilitatorResponse {
  status: number;
  /** The `error` string carried in the PAYMENT-REQUIRED header (what the SDK reads as the reason). */
  error?: string;
}

export interface WalletFixtureConfig {
  /** `"absent"` omits the `x402` block entirely. */
  x402: "absent" | { rpcUrl?: string };
  /** Top-level `rpcUrl` on the wallet config. */
  rpcUrl?: string;
}

export type FixtureExpectation =
  | {
      error: ErrorClass;
      /** Never this class (e.g. the raw TypeError older versions leaked). */
      notError?: ErrorClass;
      message?: RegExp;
      /** Matched against `PaymentRejectedError.reason`. */
      reason?: RegExp;
      /** Whether the signer was asked to sign before the error. */
      signed: boolean;
      /** Requests that reached the resource server. */
      requests: number;
    }
  | { paid: true; signed: true; requests: number };

export interface X402ErrorFixture {
  id: string;
  page: DocPage;
  /** Documented condition keys ("<page>::<label>") this fixture exercises. */
  covers: readonly string[];
  path: FixturePath;
  wallet: WalletFixtureConfig;
  /** The requirement(s) the resource server's 402 challenge advertises. */
  challenge?: PaymentRequirements[];
  /** The facilitator response to the paid retry. Omit when the SDK must refuse before retrying. */
  facilitator?: FacilitatorResponse;
  fetchOptions?: { maxAmount: bigint; allowedAssets?: string[] };
  /** Run the same payment this many times against the same wallet (default 1). */
  repeat?: number;
  expect: FixtureExpectation;
}

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const RESOURCE_URL = "https://res.test/paid";

/** The x402 config every "configured" fixture starts from. */
export const configuredWallet: WalletFixtureConfig = { x402: { rpcUrl: RPC_URL } };

/** Facilitator verify-time refusals. Mocked text: the facilitator relays these via the 402 `error`. */
export const FACILITATOR_ERRORS = {
  /** Documented code (x402.md): Soroban authorised with source-account credentials. */
  unsupportedCredentialType: "invalid_exact_stellar_payload_unsupported_credential_type",
  /**
   * The docs describe expiry ("verify and settle fail") but name no reason code,
   * so this text is illustrative. The contract the tests pin is the SDK side:
   * a typed PaymentRejectedError carrying the facilitator's reason, no retry.
   */
  authEntryExpired:
    "auth entry signature expired: current ledger is past signatureExpirationLedger; sign a fresh payload",
  spendingLimitWindow: "re-simulation rejected: spending-limit policy exceeded its tumbling-window cap",
  policyTokenMismatch:
    "re-simulation rejected: spending-limit policy is scoped to a different token than the asset being paid",
} as const;

/** The paid-retry response a facilitator refusal produces. */
export function facilitatorRejection(error: string, status = 402): Response {
  return new Response("{}", {
    status,
    headers: { "PAYMENT-REQUIRED": b64({ x402Version: 2, error, accepts: [requirements()] }) },
  });
}

/** Build the Response a fixture's facilitator field describes. */
export function facilitatorResponse(f: FacilitatorResponse): Response {
  if (f.status < 400) return new Response("paid content", { status: f.status });
  return facilitatorRejection(f.error ?? "", f.status);
}

/** The signer address every fixture wallet uses. */
export const SIGNER_ADDRESS = C_ADDRESS;

const k = (page: DocPage, label: string) => `${page}::${label}`;

export const X402_ERROR_FIXTURES: readonly X402ErrorFixture[] = [
  // ── happy path: the same pipeline, accepted (baseline for every refusal) ───
  {
    id: "x402/happy-path",
    page: "x402.md",
    covers: [],
    path: "x402.fetch",
    wallet: configuredWallet,
    challenge: [requirements()],
    facilitator: { status: 200 },
    fetchOptions: { maxAmount: 10_000_000n },
    expect: { paid: true, signed: true, requests: 2 },
  },

  // ── x402.md: X402NotConfiguredError, in each documented trigger ─────────────
  {
    id: "x402-not-configured/no-x402-config",
    page: "x402.md",
    covers: [k("x402.md", "X402NotConfiguredError")],
    path: "x402.fetch",
    wallet: { x402: "absent" },
    fetchOptions: { maxAmount: 10_000_000n },
    expect: { error: X402NotConfiguredError, message: /requires `x402` config/, signed: false, requests: 0 },
  },
  {
    id: "x402-not-configured/rpc-url-missing",
    page: "x402.md",
    covers: [k("x402.md", "X402NotConfiguredError")],
    path: "construct",
    wallet: { x402: {} },
    expect: { error: X402NotConfiguredError, signed: false, requests: 0 },
  },
  {
    id: "x402-not-configured/rpc-url-empty",
    page: "x402.md",
    covers: [k("x402.md", "X402NotConfiguredError"), k("x402.md", "TypeError")],
    path: "construct",
    wallet: { x402: { rpcUrl: "" }, rpcUrl: "" },
    expect: { error: X402NotConfiguredError, notError: TypeError, signed: false, requests: 0 },
  },
  {
    id: "x402-not-configured/rpc-url-unparseable",
    page: "x402.md",
    covers: [k("x402.md", "X402NotConfiguredError"), k("x402.md", "TypeError")],
    path: "construct",
    wallet: { x402: { rpcUrl: "not a url" } },
    expect: {
      error: X402NotConfiguredError,
      notError: TypeError,
      message: /soroban-testnet\.stellar\.org/,
      signed: false,
      requests: 0,
    },
  },

  // ── x402.md: client-side guards (nothing signed) ───────────────────────────
  {
    id: "guard/max-amount-exceeded",
    page: "x402.md",
    covers: [k("x402.md", "MaxAmountExceededError")],
    path: "x402.fetch",
    wallet: configuredWallet,
    challenge: [requirements({ amount: "5000000" })],
    fetchOptions: { maxAmount: 1_000_000n },
    expect: { error: MaxAmountExceededError, signed: false, requests: 1 },
  },
  {
    id: "guard/disallowed-asset",
    page: "x402.md",
    covers: [k("x402.md", "DisallowedAssetError")],
    path: "x402.fetch",
    wallet: configuredWallet,
    challenge: [requirements()],
    fetchOptions: { maxAmount: 10_000_000n, allowedAssets: ["COTHER"] },
    expect: { error: DisallowedAssetError, signed: false, requests: 1 },
  },
  {
    id: "guard/no-usable-option-network",
    page: "x402.md",
    covers: [k("x402.md", "NoUsablePaymentOptionError")],
    path: "x402.fetch",
    wallet: configuredWallet,
    challenge: [requirements({ network: "eip155:1" })],
    fetchOptions: { maxAmount: 10_000_000n },
    expect: { error: NoUsablePaymentOptionError, signed: false, requests: 1 },
  },
  {
    id: "guard/no-usable-option-unsponsored",
    page: "x402.md",
    covers: [k("x402.md", "NoUsablePaymentOptionError")],
    path: "x402.fetch",
    wallet: configuredWallet,
    challenge: [requirements({ extra: { areFeesSponsored: false } })],
    fetchOptions: { maxAmount: 10_000_000n },
    expect: { error: NoUsablePaymentOptionError, message: /do not sponsor fees/, signed: false, requests: 1 },
  },
  {
    id: "guard/invalid-requirements-non-integer-amount",
    page: "x402.md",
    covers: [k("x402.md", "InvalidRequirementsError")],
    path: "x402.fetch",
    wallet: configuredWallet,
    challenge: [requirements({ amount: "1.5" })],
    fetchOptions: { maxAmount: 10_000_000n },
    expect: { error: InvalidRequirementsError, signed: false, requests: 1 },
  },

  // ── x402.md: facilitator verify-time refusals (signed, never settled) ──────
  {
    id: "facilitator/unsupported-credential-type",
    page: "x402.md",
    covers: [k("x402.md", FACILITATOR_ERRORS.unsupportedCredentialType)],
    path: "x402.fetch",
    wallet: configuredWallet,
    challenge: [requirements()],
    facilitator: { status: 402, error: FACILITATOR_ERRORS.unsupportedCredentialType },
    fetchOptions: { maxAmount: 10_000_000n },
    expect: {
      error: PaymentRejectedError,
      reason: /^invalid_exact_stellar_payload_unsupported_credential_type$/,
      signed: true,
      requests: 2,
    },
  },
  {
    id: "facilitator/auth-entry-expired",
    page: "x402.md",
    covers: [k("x402.md", "Auth entry expiration")],
    path: "x402.fetch",
    wallet: configuredWallet,
    challenge: [requirements()],
    facilitator: { status: 402, error: FACILITATOR_ERRORS.authEntryExpired },
    fetchOptions: { maxAmount: 10_000_000n },
    expect: { error: PaymentRejectedError, reason: /expired/, signed: true, requests: 2 },
  },
  {
    id: "facilitator/over-budget-pre-settlement",
    page: "x402.md",
    covers: [k("x402.md", "PaymentRejectedError")],
    path: "x402.fetch",
    wallet: configuredWallet,
    challenge: [requirements({ amount: "5000000" })],
    facilitator: { status: 402, error: FACILITATOR_ERRORS.spendingLimitWindow },
    fetchOptions: { maxAmount: 10_000_000n },
    expect: { error: PaymentRejectedError, reason: /spending-limit/, signed: true, requests: 2 },
  },

  // ── buyers/spend-controls.md ───────────────────────────────────────────────
  {
    id: "spend/max-amount-exceeded",
    page: "buyers/spend-controls.md",
    covers: [k("buyers/spend-controls.md", "MaxAmountExceededError")],
    path: "x402.fetch",
    wallet: configuredWallet,
    challenge: [requirements({ amount: "5000000" })],
    facilitator: { status: 402, error: FACILITATOR_ERRORS.spendingLimitWindow },
    fetchOptions: { maxAmount: 1_000_000n },
    expect: { error: MaxAmountExceededError, signed: false, requests: 1 },
  },
  {
    id: "spend/disallowed-asset",
    page: "buyers/spend-controls.md",
    covers: [k("buyers/spend-controls.md", "DisallowedAssetError")],
    path: "x402.fetch",
    wallet: configuredWallet,
    challenge: [requirements()],
    fetchOptions: { maxAmount: 10_000_000n, allowedAssets: ["COTHER"] },
    expect: { error: DisallowedAssetError, signed: false, requests: 1 },
  },
  {
    id: "spend/on-chain-spending-limit-window",
    page: "buyers/spend-controls.md",
    covers: [
      k("buyers/spend-controls.md", "PaymentRejectedError"),
      k("buyers/spend-controls.md", "PaymentRejectedError with policy reason"),
    ],
    path: "x402.fetch",
    wallet: configuredWallet,
    // Under maxAmount, so no client-side guard can be what refuses it.
    challenge: [requirements({ amount: "5000000" })],
    facilitator: { status: 402, error: FACILITATOR_ERRORS.spendingLimitWindow },
    fetchOptions: { maxAmount: 10_000_000n },
    expect: { error: PaymentRejectedError, reason: /tumbling-window/, signed: true, requests: 2 },
  },
  {
    id: "spend/policy-token-mismatch",
    page: "buyers/spend-controls.md",
    covers: [k("buyers/spend-controls.md", "Session key signs but policy blocks")],
    path: "x402.fetch",
    wallet: configuredWallet,
    challenge: [requirements()],
    facilitator: { status: 402, error: FACILITATOR_ERRORS.policyTokenMismatch },
    fetchOptions: { maxAmount: 10_000_000n },
    expect: { error: PaymentRejectedError, reason: /different token/, signed: true, requests: 2 },
  },
  {
    id: "spend/window-reset-burst-up-to-2x",
    page: "buyers/spend-controls.md",
    covers: [k("buyers/spend-controls.md", "Up to 2x cap in short window")],
    path: "x402.fetch",
    wallet: configuredWallet,
    // Documented as expected behaviour, not an error: either side of a window
    // reset the chain accepts, so the SDK must not add a refusal of its own.
    challenge: [requirements({ amount: "5000000" })],
    facilitator: { status: 200 },
    fetchOptions: { maxAmount: 10_000_000n },
    repeat: 2,
    expect: { paid: true, signed: true, requests: 4 },
  },

  // ── advanced.md ────────────────────────────────────────────────────────────
  {
    id: "advanced/wallet-not-ready",
    page: "advanced.md",
    covers: [k("advanced.md", "WalletNotReadyError")],
    path: "pay",
    wallet: { x402: "absent" },
    expect: { error: WalletNotReadyError, message: /before pay\(\)/, signed: false, requests: 0 },
  },
];

export function fixturesFor(page: DocPage): X402ErrorFixture[] {
  return X402_ERROR_FIXTURES.filter((f) => f.page === page);
}

export function fixtureById(id: string): X402ErrorFixture {
  const f = X402_ERROR_FIXTURES.find((x) => x.id === id);
  if (!f) throw new Error(`no fixture with id ${id}`);
  return f;
}
