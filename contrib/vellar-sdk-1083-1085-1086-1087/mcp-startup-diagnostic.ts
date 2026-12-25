// #1083: how the MCP payer reports an X402NotConfiguredError raised while it
// builds a wallet at startup.
//
// Today `packages/mcp-x402-payer/src/bin.ts` never calls `createVellarWallet`:
// its own config errors are `ConfigError`s. A payer built on the wallet (the
// startup this issue describes) reaches `createVellarWallet`'s x402 guards, which
// throw `X402NotConfiguredError`. This harness runs that startup with the same
// steps and the same failure path as bin.ts: the secret is registered with the
// redactor first, and a failure becomes one `formatError` line on stderr with
// exit code 1. `mcp-startup-diagnostic.test.ts` pins both to bin.ts so the two
// cannot drift apart.

import { createVellarWallet, type VellarWalletConfig } from "../../src/client";
import { formatError, registerSecret } from "../../packages/mcp-x402-payer/src/output";

/** The exact prefix bin.ts writes before a startup failure. */
export const STARTUP_FAILURE_PREFIX = "vellar-mcp-x402-payer failed to start: ";

/** The single stderr line the payer emits for a startup failure. */
export function startupDiagnostic(err: unknown): string {
  return `${STARTUP_FAILURE_PREFIX}${formatError(err)}\n`;
}

export interface StartupOutcome {
  exitCode: 0 | 1;
  stderr: string;
  /** The raw error, for assertions on its type. Never printed as-is. */
  error?: unknown;
}

export interface StartupInput {
  /** The payer secret, registered before anything else runs, as in bin.ts. */
  secret?: string;
  /** Whatever the payer would hand `createVellarWallet`, including stray fields. */
  wallet: VellarWalletConfig;
}

/** Run the startup and capture what it would write, without touching the real streams. */
export function runPayerStartup(input: StartupInput): StartupOutcome {
  let stderr = "";
  if (input.secret) registerSecret(input.secret);
  try {
    createVellarWallet(input.wallet);
    return { exitCode: 0, stderr };
  } catch (error) {
    stderr += startupDiagnostic(error);
    return { exitCode: 1, stderr, error };
  }
}

/** The config field a startup diagnostic names, read from the SDK's backticked field names. */
export function namedField(diagnostic: string): string | undefined {
  const fields = ["x402.simulationSourceAccount", "rpcUrl", "signer", "x402"];
  return fields.find((f) => diagnostic.includes(`\`${f}\``));
}
