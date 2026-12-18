// CLI `vellar pay --max-amount` flag mirroring the SDK `maxAmount` client-side
// guard (#1060).
//
// `packages/cli/src/commands/pay.ts` currently only exposes `--max <amount>`
// in raw base units with an ad-hoc refusal message. This reference module adds
// `--max-amount <amount>` (human-readable decimal units, e.g. `0.1`) plus
// `--decimals <n>` (default `7`, the Stellar Asset Contract standard), converts
// the flag through the batch decimals-aware `maxAmount` helper (#981,
// `contrib/vellar-sdk-1019-1023-1024-1025/max-amount.ts`) into exact bigint
// base units, and enforces the ceiling through the real SDK `selectRequirements`
// guard so a quoted price above the ceiling surfaces the exact same
// `MaxAmountExceededError` semantics as `wallet.x402.fetch`.
//
// Kept inside `contrib/` per CONTRIBUTING.md rule 3; see `./README.md` for the
// step-by-step patch into `packages/cli/src/commands/pay.ts` and
// `packages/cli/README.md`.

import { Command } from "commander";
import { Keypair } from "@stellar/stellar-sdk";
import { maxAmount as convertHumanMaxAmount } from "../vellar-sdk-1019-1023-1024-1025/max-amount";
import type { Network } from "../../src/types";
import {
  CAIP2_BY_NETWORK,
  MaxAmountExceededError,
  decodePaymentRequired,
  parseAmount,
  selectRequirements,
  type PaymentRequired,
  type PaymentRequirements,
} from "../../src/x402-guards";

/** Stellar Asset Contracts (USDC, XLM SAC) default to 7 decimals (`0.1` -> `1_000_000n`). */
export const DEFAULT_ASSET_DECIMALS = 7;

/** Existing `vellar pay --max` default in base units (`1.0` unit at 7 decimals). */
export const DEFAULT_MAX_BASE_UNITS = 10_000_000n;

const RPC_URLS: Record<Network, string> = {
  testnet: "https://soroban-testnet.stellar.org",
  mainnet: "https://mainnet.sorobanrpc.com",
};

const ALLOWED_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

export interface ResolveCliMaxAmountInput {
  /** Human-readable ceiling from `--max-amount` (e.g. `"0.1"`). */
  maxAmount?: string;
  /** Raw base-unit ceiling from `--max` (e.g. `"1000000"`). */
  max?: string;
  /** True when `--max` was explicitly passed on the CLI (not Commander's default). */
  maxExplicit?: boolean;
  /** Asset decimals from `--decimals` (default `7`). */
  decimals?: string | number;
}

/**
 * Resolve the effective bigint base-unit ceiling for `vellar pay`:
 * - When `--max-amount` is supplied, converts the human-readable decimal value
 *   into exact bigint base units via the batch decimals-aware `maxAmount` helper.
 * - Rejects supplying both `--max-amount` and an explicit `--max`.
 * - Falls back to `--max` (base units) when `--max-amount` is omitted.
 */
export function resolveCliMaxAmount(input: ResolveCliMaxAmountInput): bigint {
  const decimals = parseDecimalsOption(input.decimals);

  if (input.maxAmount !== undefined) {
    if (input.maxExplicit) {
      throw new RangeError(
        "--max-amount (human-readable) and --max (base units) are mutually exclusive; pass only one.",
      );
    }
    return convertHumanMaxAmount(input.maxAmount, decimals);
  }

  if (input.max !== undefined) {
    const trimmed = input.max.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new RangeError(`--max must be a non-negative integer in base units, got '${input.max}'`);
    }
    return BigInt(trimmed);
  }

  return DEFAULT_MAX_BASE_UNITS;
}

function parseDecimalsOption(raw: string | number | undefined): number {
  if (raw === undefined) return DEFAULT_ASSET_DECIMALS;
  if (typeof raw === "number") {
    if (!Number.isInteger(raw) || raw < 0) {
      throw new RangeError(`--decimals must be a non-negative integer, got '${raw}'`);
    }
    return raw;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new RangeError(`--decimals must be a non-negative integer, got '${raw}'`);
  }
  return Number(trimmed);
}

/**
 * Enforce the SDK's `maxAmount` guard directly against a quoted requirement,
 * throwing the real `MaxAmountExceededError` when `required > ceiling`.
 */
export function enforceCliMaxAmount(
  chosen: Pick<PaymentRequirements, "amount" | "asset">,
  ceiling: bigint,
): bigint {
  const required = parseAmount(chosen.amount);
  if (required > ceiling) {
    throw new MaxAmountExceededError(required, ceiling, chosen.asset);
  }
  return required;
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function decode402Challenge(res: Response, bodyText: string): PaymentRequired | null {
  try {
    return decodePaymentRequired(res);
  } catch {
    const rawHeader = res.headers.get("payment-required");
    if (rawHeader) {
      const fromHeader = safeJsonParse(rawHeader);
      if (fromHeader && typeof fromHeader === "object") {
        return fromHeader as PaymentRequired;
      }
    }
    const fromBody = safeJsonParse(bodyText);
    if (fromBody && typeof fromBody === "object") {
      return fromBody as PaymentRequired;
    }
    return null;
  }
}

export interface CliPaymentExecutionInput {
  url: string;
  method: string;
  body?: string;
  /** Converted bigint ceiling passed straight to the SDK payment layer. */
  maxAmount: bigint;
  chosen: PaymentRequirements;
  required: PaymentRequired;
  secret: string;
  network: Network;
  rpcUrl: string;
}

export interface MakePayCommandDeps {
  /** Injectable fetch implementation (defaults to global `fetch`). */
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  /**
   * Injectable SDK payment executor invoked ONLY after all pre-signing guards
   * (including `--max-amount` / `MaxAmountExceededError`) pass. Receives the
   * converted `bigint` `maxAmount` base units.
   */
  executePayment?: (input: CliPaymentExecutionInput) => Promise<Response>;
}

/**
 * Build the `vellar pay` command with `--max-amount <amount>` and
 * `--decimals <n>`, mirroring the SDK's `maxAmount` client-side guard and
 * `MaxAmountExceededError` semantics.
 */
export function makePayCommandWithMaxAmount(deps: MakePayCommandDeps = {}): Command {
  return new Command("pay")
    .description("Pay for a resource and print the content")
    .argument("<url>", "Resource URL to pay for")
    .option("--secret <key>", "Payer secret key (S...)", process.env.VELLAR_SECRET)
    .option("--secret-file <path>", "Path to a file containing the secret key")
    .option("--max <amount>", "Maximum amount to pay in base units", String(DEFAULT_MAX_BASE_UNITS))
    .option(
      "--max-amount <amount>",
      "Maximum amount to pay in human-readable asset units (converted with --decimals; mirrors SDK maxAmount)",
    )
    .option(
      "--decimals <n>",
      "Asset decimals used to convert --max-amount into base units",
      String(DEFAULT_ASSET_DECIMALS),
    )
    .option("--network <network>", "testnet or mainnet", process.env.VELLAR_NETWORK ?? "testnet")
    .option("--rpc-url <url>", "Soroban RPC URL (defaults per network)")
    .option(
      "--method <method>",
      `HTTP method for both the probe and paid request (${ALLOWED_METHODS.join(", ")})`,
      "GET",
    )
    .option("--body <json>", "JSON body to send with the paid request (default {})")
    .option("--json", "Output raw JSON")
    .action(
      async (
        url: string,
        opts: {
          secret?: string;
          secretFile?: string;
          max: string;
          maxAmount?: string;
          decimals: string;
          network: string;
          rpcUrl?: string;
          method: string;
          body?: string;
          json?: boolean;
        },
        command: Command,
      ) => {
        const doFetch = deps.fetchImpl ?? ((u, init) => fetch(u, init));
        try {
          if (opts.network !== "testnet" && opts.network !== "mainnet") {
            console.error(`Error: --network must be 'testnet' or 'mainnet', got '${opts.network}'`);
            process.exit(1);
            return;
          }
          const network: Network = opts.network;

          let secret = opts.secret;
          if (opts.secretFile) {
            const { readFile } = await import("node:fs/promises");
            secret = (await readFile(opts.secretFile, "utf8")).trim();
          }
          if (!secret) {
            console.error(
              "Error: provide --secret-file (preferred), --secret, or the VELLAR_SECRET env var.",
            );
            process.exit(1);
            return;
          }

          try {
            Keypair.fromSecret(secret);
          } catch {
            console.error("Error: invalid Stellar secret key (expected an S... seed).");
            process.exit(1);
            return;
          }

          let ceiling: bigint;
          try {
            ceiling = resolveCliMaxAmount({
              maxAmount: opts.maxAmount,
              max: opts.max,
              maxExplicit: command.getOptionValueSource("max") === "cli",
              decimals: opts.decimals,
            });
          } catch (err) {
            console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
            process.exit(1);
            return;
          }

          const method = opts.method.toUpperCase();
          if (!(ALLOWED_METHODS as readonly string[]).includes(method)) {
            console.error(
              `Error: --method must be one of ${ALLOWED_METHODS.join(", ")}, got '${opts.method}'`,
            );
            process.exit(1);
            return;
          }
          const hasBody = method !== "GET" && method !== "HEAD";

          let requestBody = "{}";
          if (opts.body !== undefined) {
            if (safeJsonParse(opts.body) === null && opts.body.trim() !== "null") {
              console.error(`Error: --body must be valid JSON, got '${opts.body}'`);
              process.exit(1);
              return;
            }
            requestBody = opts.body;
          }

          // 1. Unpaid probe.
          const unpaid = await doFetch(url, {
            method,
            ...(hasBody
              ? { headers: { "Content-Type": "application/json" }, body: requestBody }
              : {}),
          });
          if (unpaid.ok) {
            console.log(await unpaid.text());
            console.error("(No payment was required, so nothing was spent.)");
            return;
          }
          if (unpaid.status !== 402) {
            console.error(`Unexpected status: ${unpaid.status} ${unpaid.statusText}`);
            process.exit(1);
            return;
          }

          const bodyText = await unpaid.text();
          const required = decode402Challenge(unpaid, bodyText);
          if (!required?.accepts?.length) {
            console.error("Got a 402 but could not decode the payment challenge.");
            process.exit(1);
            return;
          }

          // 2. Apply the SDK's own pure guard layer (`selectRequirements`),
          //    which enforces scheme/network, sponsored fees, cheapest-option
          //    selection, AND throws `MaxAmountExceededError` before signing.
          const caip2 = CAIP2_BY_NETWORK[network];
          let chosen: PaymentRequirements;
          try {
            chosen = selectRequirements(required, { maxAmount: ceiling }, caip2);
          } catch (err) {
            if (err instanceof MaxAmountExceededError) {
              if (opts.json) {
                console.log(
                  JSON.stringify(
                    {
                      error: err.name,
                      message: err.message,
                      required: err.required.toString(),
                      maxAmount: err.maxAmount.toString(),
                      asset: err.asset,
                    },
                    null,
                    2,
                  ),
                );
              } else {
                console.error(`${err.name}: ${err.message}`);
              }
              process.exit(1);
              return;
            }
            console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
            process.exit(1);
            return;
          }

          if (!deps.executePayment) {
            throw new Error(
              "No payment executor configured. In packages/cli/src/commands/pay.ts, pass the converted maxAmount bigint to the x402 payment builder.",
            );
          }

          // 3. Hand the converted bigint `maxAmount` ceiling to the SDK/payment executor.
          const paid = await deps.executePayment({
            url,
            method,
            ...(hasBody ? { body: requestBody } : {}),
            maxAmount: ceiling,
            chosen,
            required,
            secret,
            network,
            rpcUrl: opts.rpcUrl ?? RPC_URLS[network],
          });

          const text = await paid.text();
          if (paid.status !== 200) {
            console.error(`Not unlocked: HTTP ${paid.status}`);
            console.error(text);
            process.exit(1);
            return;
          }

          if (opts.json) {
            console.log(JSON.stringify({ response: safeJsonParse(text) }, null, 2));
            return;
          }
          console.log(text);
        } catch (err) {
          console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
          process.exit(1);
        }
      },
    );
}
