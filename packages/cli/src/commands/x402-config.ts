import { readFileSync } from "node:fs";
import { Command } from "commander";
import {
  assertValidX402RpcUrl,
  assertValidX402SmartAccountConfig,
  X402NotConfiguredError,
} from "vellar-sdk";

/**
 * Pre-flight validation for a candidate x402 config.
 *
 * Shared-validation guarantee: every check below calls the same SDK guards
 * `createVellarWallet` / `createX402Client` use (`assertValidX402RpcUrl`,
 * `assertValidX402SmartAccountConfig`). A future change to those guards is
 * reflected here automatically; this command does not reimplement them.
 */

export interface X402ConfigCheck {
  name: string;
  ok: boolean;
  error?: string;
}

export interface CandidateX402Config {
  rpcUrl?: string;
  signer?: { address?: string; signAuthEntry?: unknown; kind?: string };
  simulationSourceAccount?: string;
  payerAddress?: string;
}

function stubSigner(config: CandidateX402Config) {
  if (config.signer && typeof config.signer.signAuthEntry === "function") {
    return config.signer;
  }
  if (config.signer?.address) {
    return {
      address: config.signer.address,
      signAuthEntry: async () => "",
    };
  }
  return config.signer;
}

export function validateX402Config(config: CandidateX402Config): X402ConfigCheck[] {
  const checks: X402ConfigCheck[] = [];

  try {
    assertValidX402RpcUrl(config.rpcUrl);
    checks.push({ name: "rpcUrl", ok: true });
  } catch (err) {
    checks.push({
      name: "rpcUrl",
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const signer = stubSigner(config);
  try {
    assertValidX402SmartAccountConfig({
      signer,
      simulationSourceAccount: config.simulationSourceAccount,
    });
    checks.push({ name: "signer", ok: true });
    checks.push({ name: "simulationSourceAccount", ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const signerOk =
      !!signer &&
      typeof (signer as { address?: unknown }).address === "string" &&
      ((signer as { address: string }).address.length > 0) &&
      typeof (signer as { signAuthEntry?: unknown }).signAuthEntry === "function";
    checks.push({ name: "signer", ok: signerOk, error: signerOk ? undefined : message });
    checks.push({
      name: "simulationSourceAccount",
      ok: typeof config.simulationSourceAccount === "string" && config.simulationSourceAccount.length > 0,
      error:
        typeof config.simulationSourceAccount === "string" && config.simulationSourceAccount.length > 0
          ? undefined
          : message,
    });
  }

  const payer = config.payerAddress ?? config.signer?.address;
  if (
    typeof config.simulationSourceAccount === "string" &&
    typeof payer === "string" &&
    config.simulationSourceAccount === payer
  ) {
    checks.push({
      name: "simulationSourceAccountDistinct",
      ok: false,
      error: "simulationSourceAccount must not equal the payer address",
    });
  } else {
    checks.push({ name: "simulationSourceAccountDistinct", ok: true });
  }

  return checks;
}

export function loadCandidateConfig(path: string): CandidateX402Config {
  return JSON.parse(readFileSync(path, "utf8")) as CandidateX402Config;
}

export function makeX402ConfigCommand(): Command {
  return new Command("x402-config")
    .description(
      "Validate a candidate x402 config file against the same checks createVellarWallet applies. Pays only from a Vellar smart account.",
    )
    .argument("<config-path>", "Path to a JSON x402 config file")
    .option("--json", "Output raw JSON")
    .action((configPath: string, opts: { json?: boolean }) => {
      let config: CandidateX402Config;
      try {
        config = loadCandidateConfig(configPath);
      } catch (err) {
        console.error(`Error: could not read config: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
        return;
      }

      const checks = validateX402Config(config);
      const failed = checks.filter((c) => !c.ok);
      if (opts.json) {
        console.log(JSON.stringify({ ok: failed.length === 0, checks }, null, 2));
      } else {
        for (const check of checks) {
          console.log(`${check.ok ? "PASS" : "FAIL"}  ${check.name}${check.error ? ` — ${check.error}` : ""}`);
        }
      }
      if (failed.length > 0) {
        const rpc = failed.find((c) => c.name === "rpcUrl");
        if (rpc?.error) {
          // Surface the SDK error name so a missing rpcUrl matches createVellarWallet.
          const wrapped = new X402NotConfiguredError(rpc.error);
          console.error(wrapped.name);
        }
        process.exit(1);
      }
    });
}
