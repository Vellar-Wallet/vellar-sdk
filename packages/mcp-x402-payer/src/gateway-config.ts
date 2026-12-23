// Optional Circle Gateway configuration.
//
// Everything here is OFF unless a Gateway key is supplied. With no key set,
// `loadGatewayConfig` returns undefined and the payer behaves exactly as it did
// before Gateway support existed.
//
// Why a separate key and a separate ceiling: Gateway settles in USDC on an EVM
// chain from an EVM key, while the default rail settles on Stellar from an ed25519
// key. They are different accounts holding different money, so the Gateway
// session ceiling is its own number and is never shared with, or derived from,
// the Stellar ceilings.

import { readFileSync } from "node:fs";
import { ConfigError } from "./errors.js";

/** Chain used when `VELLAR_X402_GATEWAY_CHAIN` is unset. Testnet on purpose. */
export const DEFAULT_GATEWAY_CHAIN = "arcTestnet";

export interface GatewayConfig {
  /** Circle chain name, e.g. "arcTestnet". Validated against Circle's list at session load. */
  readonly chain: string;
  /** Session ceiling in USDC base units (6 decimals). Enforced by this process. */
  readonly ceiling: bigint;
  /** EVM private key (0x…). Non-enumerable: absent from JSON, spread and logs. */
  readonly privateKey: string;
}

/**
 * Read the Gateway key from `VELLAR_X402_GATEWAY_KEY`, or from the file named by
 * `VELLAR_X402_GATEWAY_KEY_FILE`. The file form keeps it out of the process
 * environment. Returns undefined when neither is set.
 */
function readGatewayKey(env: NodeJS.ProcessEnv): string | undefined {
  const file = env.VELLAR_X402_GATEWAY_KEY_FILE?.trim();
  const inline = env.VELLAR_X402_GATEWAY_KEY?.trim();

  if (file && inline) {
    throw new ConfigError(
      "Set exactly one of VELLAR_X402_GATEWAY_KEY or VELLAR_X402_GATEWAY_KEY_FILE, not both.",
    );
  }

  let key: string | undefined;
  if (file) {
    try {
      key = readFileSync(file, "utf8").trim();
    } catch (err) {
      // Report the PATH, never the contents.
      throw new ConfigError(
        `VELLAR_X402_GATEWAY_KEY_FILE could not be read (${file}): ${
          err instanceof Error ? err.message : "unknown error"
        }`,
      );
    }
  } else if (inline) {
    key = inline;
  }
  if (key === undefined) return undefined;

  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
    // Deliberately says nothing about the value itself.
    throw new ConfigError(
      "The configured Gateway key is not a valid EVM private key (0x followed by 64 hex characters).",
    );
  }
  return key;
}

function parseCeiling(raw: string | undefined): bigint {
  const value = raw?.trim();
  if (!value) {
    throw new ConfigError(
      "VELLAR_X402_GATEWAY_CEILING is required when a Gateway key is set: the most USDC (in base " +
        "units, 6 decimals; 1000000 = 1 USDC) this server may spend through Gateway in one session. " +
        "It is never defaulted, so the limiter fails closed.",
    );
  }
  if (!/^\d+$/.test(value)) {
    throw new ConfigError(
      `VELLAR_X402_GATEWAY_CEILING must be a non-negative integer in base units, got ${JSON.stringify(value)}.`,
    );
  }
  const ceiling = BigInt(value);
  if (ceiling === 0n) {
    throw new ConfigError(
      "VELLAR_X402_GATEWAY_CEILING is 0, which would refuse every Gateway payment.",
    );
  }
  return ceiling;
}

/**
 * Build the optional Gateway configuration. Returns undefined when no key is
 * configured. Throws `ConfigError` (never quoting the key) on bad input, and
 * when Gateway options are set without a key, because silently ignoring them
 * would look like Gateway is configured when it is not.
 */
export function loadGatewayConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig | undefined {
  const privateKey = readGatewayKey(env);

  if (privateKey === undefined) {
    const stray = ["VELLAR_X402_GATEWAY_CHAIN", "VELLAR_X402_GATEWAY_CEILING"].filter(
      (name) => (env[name] ?? "").trim() !== "",
    );
    if (stray.length > 0) {
      throw new ConfigError(
        `${stray.join(" and ")} ${stray.length > 1 ? "are" : "is"} set but no Gateway key is. ` +
          "Set VELLAR_X402_GATEWAY_KEY or VELLAR_X402_GATEWAY_KEY_FILE, or unset them.",
      );
    }
    return undefined;
  }

  const config = {
    chain: env.VELLAR_X402_GATEWAY_CHAIN?.trim() || DEFAULT_GATEWAY_CHAIN,
    ceiling: parseCeiling(env.VELLAR_X402_GATEWAY_CEILING),
  };

  // Non-enumerable, for the same reason as the Stellar secret in config.ts.
  Object.defineProperty(config, "privateKey", {
    value: privateKey,
    enumerable: false,
    writable: false,
    configurable: false,
  });
  return Object.freeze(config) as unknown as GatewayConfig;
}
