// Library surface, for embedding the payer in another host or testing it.
// The runnable server is ./bin.ts (`vellar-mcp-x402-payer`).

export { loadConfig, type PayerConfig, type PayerNetwork } from "./config.js";
export { DEFAULT_GATEWAY_CHAIN, loadGatewayConfig, type GatewayConfig } from "./gateway-config.js";
export {
  GATEWAY_BATCH_NAME,
  createGatewayRail,
  createRoutingPayer,
  isGatewayRequirement,
  loadGatewaySession,
  mergeLedgers,
  type GatewayRail,
  type GatewayRailDeps,
  type GatewaySession,
  type RoutingPayerDeps,
} from "./gateway.js";
export * from "./errors.js";
export { createMutex, createSpendLedger, type SpendLedger, type SpendSnapshot } from "./ledger.js";
export {
  clearRegisteredSecrets,
  formatError,
  log,
  redact,
  registerSecret,
  renderUntrusted,
  truncateUtf8,
  type LogLevel,
  type Truncated,
} from "./output.js";
export {
  DEFAULT_FACILITATOR_URL,
  NoPayableResultError,
  payAndCall,
  selectCandidates,
  type Candidate,
  type PayAndCallDeps,
  type PayAndCallResult,
} from "./pay-and-call.js";
export {
  createPayer,
  type FetchLike,
  type PayResult,
  type Payer,
  type PayerDeps,
  type QuoteResult,
  type QuotedOption,
  type ResourceContent,
} from "./payer.js";
export {
  assertV2Challenge,
  narrowTo,
  toGuardView,
  type X402Challenge,
  type X402Requirement,
  type X402ResourceInfo,
} from "./protocol.js";
export { createMcpServer, startStdio, type ServerDeps } from "./server.js";
export { createOfficialSigner, createSmartAccountSigner, type PaymentSigner } from "./signer.js";
export { createSmartAccountScheme, SmartAccountAuthError, type SchemeClientLike } from "./smart-account-scheme.js";
