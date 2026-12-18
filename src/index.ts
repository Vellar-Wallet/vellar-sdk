// vellar-sdk — passkey smart-wallet SDK for Stellar.
//
// Public entry point: `createVellarWallet(config)` (see ./client). The lower-level
// building blocks below remain exported for advanced integrators who want to
// compose their own flows.
//
// (balances-rpc is intentionally NOT re-exported here — import it from
// "vellar-sdk/rpc" so stellar-sdk stays out of bundles that don't need it)
export * from "./types";
export * from "./client";
export * from "./config";
export * from "./http-backend";
export * from "./balances";
export * from "./connector";
export * from "./passkeykit-connector";
export * from "./payments";
export * from "./payments-client";
export * from "./policy-types";
export * from "./policy-client";
export * from "./policy-facade";
export * from "./agents-facade";
// x402 scope boundary: these exports implement the smart-account (C-address)
// path only. There is intentionally NO classic G-keypair x402 helper in this
// package — a plain keypair payment is a single auth-entry signature and lives
// in the facilitator repo's examples/buyer-classic.mjs. Do not add a partial
// classic signer here; see website/content/docs/x402-classic-vs-smart-account.md
// for the tradeoffs and website/content/docs/x402-choosing-a-path.md to pick a
// path. Enforced by src/x402-classic-scope.test.ts.
export * from "./x402-types";
export * from "./x402-auth-entry";
export * from "./x402-signer";
export * from "./x402-signer-capabilities";
export * from "./x402-budget-attributes";
export * from "./x402-client";
export * from "./x402-facade";
export * from "./x402-request-auth";
export * from "./x402-version";
export * from "./session";
export * from "./tx-status";
export * from "./circuit-breaker";
export * from "./operator-config";
export * from "./health";
export * from "./settlement-failure";
export * from "./facilitator-defaults";
export * from "./facilitator-host";

/** Stable v1 API — breaking changes only in major semver releases. */
export * from "./v1-exports";

/** Experimental API — may change in any release. Prefer this namespace for new code. */
export * as experimental from "./experimental-exports";

// Legacy flat re-exports of experimental symbols (same stability as experimental.*).
export * from "./experimental-exports";
