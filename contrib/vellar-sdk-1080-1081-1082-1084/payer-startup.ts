// MCP payer startup check for simulationSourceAccount (#1081).
//
// Mirrors the startup order of packages/mcp-x402-payer/src/bin.ts and inserts
// one step: after the config parses and before anything is served, a
// configured simulationSourceAccount must be a distinct, funded classic
// account. Refusing to start is the point: the payer runs unattended, so an
// error at startup is read by the operator who can fix it, while the same
// error on the first payment is read by an agent that cannot.
//
// The payer has no simulationSourceAccount setting on `dev` today: the
// smart-account path simulates from NULL_ACCOUNT and the official path from the
// payer's own key. This module reads it from VELLAR_X402_SIMULATION_SOURCE, the
// variable proposed for the payer config in proposed/mcp-x402-payer.patch, so
// the check exists before the first code path that needs it does.

import { Keypair } from "@stellar/stellar-sdk";
import { loadConfig, type PayerConfig } from "../../packages/mcp-x402-payer/src/config";
import { ConfigError } from "../../packages/mcp-x402-payer/src/errors";
import { assertFundedSimulationSource, rpcAccountLookup, type AccountLookup } from "./funded-account";

export const SIMULATION_SOURCE_ENV = "VELLAR_X402_SIMULATION_SOURCE";

/** Same defaults as packages/mcp-x402-payer/src/signer.ts. */
export const DEFAULT_RPC_URL: Record<PayerConfig["network"], string> = {
  testnet: "https://soroban-testnet.stellar.org",
  mainnet: "https://mainnet.sorobanrpc.com",
};

export function readSimulationSource(env: NodeJS.ProcessEnv): string | undefined {
  const raw = env[SIMULATION_SOURCE_ENV];
  if (raw === undefined) return undefined;
  const value = raw.trim();
  if (value === "") {
    // Set-but-empty is a typo, not "unset". Treating it as unset would skip the check silently.
    throw new ConfigError(`${SIMULATION_SOURCE_ENV} is set but empty. Unset it or name a funded G-account.`);
  }
  return value;
}

/** Every address the payer signs or pays from. The simulation source must be none of them. */
export function payerAddresses(config: PayerConfig): string[] {
  const key = Keypair.fromSecret(config.secret).publicKey();
  return config.walletAddress !== undefined ? [key, config.walletAddress] : [key];
}

export interface SimulationSourceStartupOptions {
  env: NodeJS.ProcessEnv;
  config: PayerConfig;
  /** Builds the ledger lookup for an RPC URL. Defaults to Soroban RPC getLedgerEntries. */
  lookupFor?: (rpcUrl: string) => AccountLookup;
}

/**
 * Validates the configured simulationSourceAccount. Resolves `{ checked: false }`
 * when none is configured, `{ checked: true, account }` when it is funded and
 * distinct; otherwise throws one of the funded-account errors.
 */
export async function checkSimulationSourceAtStartup(
  options: SimulationSourceStartupOptions,
): Promise<{ checked: false } | { checked: true; account: string }> {
  const account = readSimulationSource(options.env);
  if (account === undefined) return { checked: false };

  const { config } = options;
  const rpcUrl = config.rpcUrl ?? DEFAULT_RPC_URL[config.network];
  const lookup = (options.lookupFor ?? ((url) => rpcAccountLookup(url)))(rpcUrl);
  await assertFundedSimulationSource({
    account,
    payerAddresses: payerAddresses(config),
    network: config.network,
    lookup,
  });
  return { checked: true, account };
}

export interface StartPayerHooks {
  env: NodeJS.ProcessEnv;
  /** The existing x402 version floor (checkX402VellarSdkVersion in bin.ts). */
  checkVersion: () => void;
  lookupFor?: (rpcUrl: string) => AccountLookup;
  /** Everything bin.ts does after validation: signer, payer, MCP server, stdio. */
  start: (config: PayerConfig) => Promise<void>;
}

/** bin.ts `main()` with the simulation-source check in place. `start` runs only if every check passes. */
export async function startPayer(hooks: StartPayerHooks): Promise<void> {
  hooks.checkVersion();
  const config = loadConfig(hooks.env);
  await checkSimulationSourceAtStartup({
    env: hooks.env,
    config,
    ...(hooks.lookupFor ? { lookupFor: hooks.lookupFor } : {}),
  });
  await hooks.start(config);
}
