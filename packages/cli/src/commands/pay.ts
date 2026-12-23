import { Command } from "commander";
import { Keypair } from "@stellar/stellar-sdk";
import type { Network } from "@x402/core/types";
import {
  DEFAULT_GATEWAY_CHAIN,
  GatewayPaymentError,
  explainGatewayRejection,
  loadGatewaySession,
  offersGateway,
  payGateway,
} from "./gateway.js";
import { decodeChallenge, type Requirement } from "./quote.js";

const RPC_URLS: Record<string, string> = {
  testnet: "https://soroban-testnet.stellar.org",
  mainnet: "https://mainnet.sorobanrpc.com",
};

export function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const NETWORK_IDS: Record<string, Network> = {
  testnet: "stellar:testnet",
  mainnet: "stellar:pubnet",
};

const ALLOWED_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

/**
 * Pick the requirement to pay. Only `exact` is payable from a classic keypair
 * here: `upto` needs a contract call the official client does not build, so an
 * upto-only seller is reported rather than half-attempted.
 */
export function selectRequirement(
  accepts: Requirement[],
  network: Network,
): { chosen?: Requirement; reason?: string } {
  const onNetwork = accepts.filter((a) => a.network === network);
  if (onNetwork.length === 0) {
    return { reason: `no payment option for ${network}` };
  }
  const exact = onNetwork.filter((a) => a.scheme === "exact");
  if (exact.length === 0) {
    const schemes = [...new Set(onNetwork.map((a) => a.scheme ?? "unknown"))].join(", ");
    return { reason: `no 'exact' option (seller offers: ${schemes})` };
  }
  // Cheapest allowed option, so a seller offering several cannot have the
  // dearest one picked by list order.
  const chosen = exact.reduce((lo, a) =>
    BigInt(a.amount ?? "0") < BigInt(lo.amount ?? "0") ? a : lo,
  );
  return { chosen };
}

export function makePayCommand(): Command {
  return new Command("pay")
    .description("Pay for a resource and print the content")
    .argument("<url>", "Resource URL to pay for")
    .option("--secret <key>", "Payer secret key (S...)", process.env.VELLAR_SECRET)
    .option("--secret-file <path>", "Path to a file containing the secret key")
    .option("--max <amount>", "Maximum amount to pay in base units", "10000000")
    .option("--network <network>", "testnet or mainnet", process.env.VELLAR_NETWORK ?? "testnet")
    .option("--rpc-url <url>", "Soroban RPC URL (defaults per network)")
    .option(
      "--gateway-key-file <path>",
      "File containing an EVM private key (0x...) to pay Circle Gateway sellers (preferred over --gateway-key)",
    )
    .option(
      "--gateway-key <key>",
      "EVM private key (0x...) to pay Circle Gateway sellers",
      process.env.VELLAR_GATEWAY_KEY,
    )
    .option(
      "--gateway-chain <chain>",
      "Circle Gateway chain for Gateway payments (arcTestnet, baseSepolia, ...)",
      process.env.VELLAR_GATEWAY_CHAIN ?? DEFAULT_GATEWAY_CHAIN,
    )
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
          network: string;
          rpcUrl?: string;
          gatewayKey?: string;
          gatewayKeyFile?: string;
          gatewayChain: string;
          method: string;
          body?: string;
          json?: boolean;
        },
      ) => {
        try {
          if (!RPC_URLS[opts.network]) {
            console.error(`Error: --network must be 'testnet' or 'mainnet', got '${opts.network}'`);
            process.exit(1);
          }

          // A secret on the command line lands in shell history and in the
          // process table, so --secret-file is preferred and tried first.
          let secret = opts.secret;
          if (opts.secretFile) {
            const { readFile } = await import("node:fs/promises");
            secret = (await readFile(opts.secretFile, "utf8")).trim();
          }
          // The Gateway key is a separate EVM key for the second rail. Read it the
          // same way (file preferred) and never echo it.
          let gatewayKey = opts.gatewayKey;
          if (opts.gatewayKeyFile) {
            const { readFile } = await import("node:fs/promises");
            gatewayKey = (await readFile(opts.gatewayKeyFile, "utf8")).trim();
          }

          if (!secret && !gatewayKey) {
            console.error(
              "Error: provide --secret-file (preferred), --secret, or the VELLAR_SECRET env var.",
            );
            console.error(
              "       To pay a Circle Gateway seller instead, provide --gateway-key-file or VELLAR_GATEWAY_KEY.",
            );
            process.exit(1);
            return;
          }

          let keypair: Keypair | undefined;
          if (secret) {
            try {
              keypair = Keypair.fromSecret(secret);
            } catch {
              // Never echo the value back: it is a secret even when malformed.
              console.error("Error: invalid Stellar secret key (expected an S... seed).");
              process.exit(1);
              return;
            }
          }

          let maxAmount: bigint;
          try {
            maxAmount = BigInt(opts.max);
          } catch {
            console.error(`Error: --max must be an integer in base units, got '${opts.max}'`);
            process.exit(1);
            return;
          }

          const method = opts.method.toUpperCase();
          if (!ALLOWED_METHODS.includes(method)) {
            console.error(
              `Error: --method must be one of ${ALLOWED_METHODS.join(", ")}, got '${opts.method}'`,
            );
            process.exit(1);
            return;
          }
          // GET never carries a body: fetch throws ("Request with GET/HEAD
          // method cannot have body") if one is attached, so both requests
          // below gate on this rather than sending a body unconditionally.
          // (HEAD is excluded from ALLOWED_METHODS above, so only GET matters
          // here, but the check stays defensive rather than assuming that.)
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

          // Closure so the Gateway branch can reuse the probe's decoded challenge
          // and this command's output conventions.
          let probedChallenge: ReturnType<typeof decodeChallenge> = null;
          const payViaGateway = async (): Promise<void> => {
            try {
              const session = await loadGatewaySession(gatewayKey as string, opts.gatewayChain);
              const outcome = await payGateway({
                url,
                method,
                ...(hasBody ? { body: requestBody } : {}),
                required: probedChallenge as NonNullable<typeof probedChallenge>,
                maxAmount,
                session,
              });
              if (outcome.response.status !== 200) {
                if (opts.json) {
                  console.log(
                    JSON.stringify(
                      { response: safeJsonParse(outcome.text), extensionResponses: outcome.extensionResponses },
                      null,
                      2,
                    ),
                  );
                  process.exit(1);
                  return;
                }
                console.error(`Not unlocked: HTTP ${outcome.response.status}`);
                console.error(outcome.text);
                console.error(`\n  ${explainGatewayRejection(outcome.text)}`);
                process.exit(1);
                return;
              }
              if (opts.json) {
                console.log(
                  JSON.stringify(
                    {
                      response: safeJsonParse(outcome.text),
                      settlement: outcome.settlement,
                      extensionResponses: outcome.extensionResponses,
                    },
                    null,
                    2,
                  ),
                );
                return;
              }
              console.error(`Payer:      ${outcome.payer}`);
              console.error(`Paid:       ${outcome.price} base units of ${outcome.chosen.asset ?? "?"} (Circle Gateway, ${session.network})`);
              if (outcome.settlement?.transaction) console.error(`Settlement: ${outcome.settlement.transaction}`);
              if (outcome.extensionResponses) console.error(`Extensions: ${outcome.extensionResponses}`);
              console.error("---");
              console.log(outcome.text);
            } catch (err) {
              if (err instanceof GatewayPaymentError) {
                console.error(`Error: ${err.message}`);
              } else {
                console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
              }
              process.exit(1);
            }
          };

          // 1. Unpaid probe, same method/body as the paid request: a POST-only
          //    endpoint has no GET route to 402 off of, so probing with a
          //    hardcoded GET would 404/405 instead of surfacing the challenge.
          const unpaid = await fetch(url, {
            method,
            ...(hasBody ? { headers: { "Content-Type": "application/json" }, body: requestBody } : {}),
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

          const required = decodeChallenge(
            unpaid.headers.get("payment-required"),
            await unpaid.text(),
          );
          if (!required?.accepts?.length) {
            console.error("Got a 402 but could not decode the payment challenge.");
            process.exit(1);
            return;
          }
          probedChallenge = required;

          const networkId = NETWORK_IDS[opts.network] as Network;
          const { chosen, reason } = selectRequirement(required.accepts, networkId);

          // Rail choice. Stellar is the default and is untouched: Gateway is used
          // only when there is no payable Stellar option, or when the caller gave
          // no Stellar secret at all.
          const gatewayOffered = offersGateway(required.accepts);
          if (gatewayOffered && gatewayKey && (!chosen || !keypair)) {
            await payViaGateway();
            return;
          }
          if (!chosen) {
            console.error(`Error: ${reason}`);
            if (gatewayOffered && !gatewayKey) {
              console.error(
                "  The seller offers Circle Gateway. Provide --gateway-key-file or VELLAR_GATEWAY_KEY to pay it.",
              );
            }
            process.exit(1);
            return;
          }
          if (!keypair) {
            console.error(
              "Error: this seller needs a Stellar payment, but no Stellar secret was provided " +
                "(--secret-file, --secret or VELLAR_SECRET).",
            );
            process.exit(1);
            return;
          }

          // 2. Enforce the ceiling BEFORE signing. A refusal here costs nothing
          //    and spends nothing.
          const price = BigInt(chosen.amount ?? "0");
          if (price > maxAmount) {
            console.error(
              `Refused: price ${price} exceeds --max ${maxAmount} (base units). Nothing was signed.`,
            );
            process.exit(1);
            return;
          }

          // Without sponsorship the payer needs XLM of its own for the fee.
          if (chosen.extra?.areFeesSponsored !== true) {
            console.error(
              "Refused: the seller does not advertise sponsored fees " +
                "(extra.areFeesSponsored is not true). Nothing was signed.",
            );
            process.exit(1);
            return;
          }

          // 3. Build and sign. The scheme assembles the SEP-41 transfer, signs
          //    the payer's auth entry, and sets expiry from maxTimeoutSeconds.
          //    Signatures expire in ledgers (~5s each), so a payload is signed
          //    per attempt and never cached.
          const { x402Client } = await import("@x402/core/client");
          const { x402HTTPClient } = await import("@x402/core/http");
          const { ExactStellarScheme } = await import("@x402/stellar/exact/client");
          const { createEd25519Signer } = await import("@x402/stellar");

          const signer = createEd25519Signer(secret as string, networkId);
          const client = new x402Client().register(
            networkId,
            new ExactStellarScheme(signer, { url: opts.rpcUrl ?? (RPC_URLS[opts.network] as string) }),
          );
          const http = new x402HTTPClient(client);

          let payload;
          try {
            payload = await client.createPaymentPayload(required);
          } catch (err) {
            console.error(
              `Could not build the payment: ${err instanceof Error ? err.message : String(err)}`,
            );
            console.error("  Common causes: no trustline to the asset, or an empty balance.");
            process.exit(1);
            return;
          }

          // 4. Retry with the payment attached, same method/body as the probe.
          const paid = await fetch(url, {
            method,
            headers: {
              ...http.encodePaymentSignatureHeader(payload),
              ...(hasBody ? { "Content-Type": "application/json" } : {}),
            },
            ...(hasBody ? { body: requestBody } : {}),
          });
          const text = await paid.text();
          // Set by the facilitator's /settle route from the bazaar onAfterSettle
          // hook's outcome (src/bazaar.ts, src/server.ts in vellar-facilitator) —
          // relayed unchanged by a seller that forwards facilitator response
          // headers. Absent if the seller doesn't relay it or the hook never ran
          // (e.g. settlement failed before reaching the success branch).
          const extensionResponses = paid.headers.get("extension-responses");

          if (paid.status !== 200) {
            if (opts.json) {
              console.log(
                JSON.stringify({ response: safeJsonParse(text), extensionResponses }, null, 2),
              );
              process.exit(1);
              return;
            }
            console.error(`Not unlocked: HTTP ${paid.status}`);
            console.error(text);
            console.error(
              "\n  Roughly one settle in three fails on testnet with an empty transaction " +
                "field.\n  An empty transaction means nothing was spent: retry, signing a " +
                "fresh payload.\n  A non-empty transaction means fees were charged: do not retry.",
            );
            process.exit(1);
            return;
          }

          const body = safeJsonParse(text);

          if (opts.json) {
            console.log(JSON.stringify({ response: body, extensionResponses }, null, 2));
            return;
          }

          const settlement = (body as { settlement?: { transaction?: string } } | null)?.settlement;
          if (settlement?.transaction) {
            console.error(`Payer:      ${keypair.publicKey()}`);
            console.error(`Paid:       ${price} base units of ${chosen.asset ?? "?"}`);
            console.error(`Settlement: ${settlement.transaction}`);
            if (extensionResponses) console.error(`Extensions: ${extensionResponses}`);
            console.error("---");
          }
          console.log(text);
        } catch (err) {
          console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
          process.exit(1);
        }
      },
    );
}
