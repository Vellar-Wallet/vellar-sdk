// Paying Circle Gateway (Nanopayments) requirements from the CLI.
//
// Gateway is a second payment rail next to the Stellar one. A seller that takes
// it advertises an `exact` option whose `extra.name` is "GatewayWalletBatched"
// on an EVM network (for example Arc testnet, eip155:5042002). The buyer signs
// an EIP-712 authorization with an EVM key, and Circle batches the settlement,
// so the payment itself needs no gas.
//
// What stays the same as the Stellar path: the price is checked against --max
// BEFORE anything is signed, and a refusal costs nothing.
//
// What differs, and why it matters:
//  - The key is an EVM private key, not a Stellar secret. They are never
//    interchangeable and are supplied by separate options.
//  - The buyer spends from a Gateway balance that was deposited beforehand, not
//    from a wallet at payment time. A missing balance is the common failure, so
//    it is checked up front and reported with the exact shortfall.
//  - Nanopayments need an EOA. They do not support smart contract accounts
//    (ERC-1271), so a smart wallet's on-chain spending policy cannot be
//    enforced on this path. --max is the only limit here, and it is enforced by
//    this process, not by a contract.
//
// Circle's client is an OPTIONAL dependency, loaded only when a Gateway payment
// is actually made, so a Stellar-only install never pays for it.

import type { PaymentRequired, PaymentRequirements } from "@x402/core/types";

/** `extra.name` Circle puts on a requirement that settles through Gateway. */
export const GATEWAY_BATCH_NAME = "GatewayWalletBatched";

/** Chain used when none is given. Testnet on purpose: mainnet must be asked for. */
export const DEFAULT_GATEWAY_CHAIN = "arcTestnet";

/** Header the paid retry carries (x402 v2). */
const PAYMENT_SIGNATURE_HEADER = "Payment-Signature";

export class GatewayPaymentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GatewayPaymentError";
  }
}

/** The buyer's Gateway balance is below the price. Carries both numbers. */
export class InsufficientGatewayBalanceError extends GatewayPaymentError {
  readonly available: bigint;
  readonly required: bigint;
  constructor(available: bigint, required: bigint, formattedAvailable?: string) {
    super(
      `Insufficient Gateway balance: ${formattedAvailable ?? available.toString()} available ` +
        `(${available} base units), ${required} base units needed. Nothing was signed. ` +
        `Deposit USDC into Gateway first (for example with Circle's GatewayClient.deposit).`,
    );
    this.name = "InsufficientGatewayBalanceError";
    this.available = available;
    this.required = required;
  }
}

/** True when this requirement settles through Circle Gateway. */
export function isGatewayRequirement(r: PaymentRequirements): boolean {
  const name = (r.extra as Record<string, unknown> | undefined | null)?.name;
  return r.scheme === "exact" && name === GATEWAY_BATCH_NAME;
}

/** True when any offered option settles through Circle Gateway. */
export function offersGateway(accepts: readonly PaymentRequirements[]): boolean {
  return accepts.some(isGatewayRequirement);
}

/**
 * Pick the Gateway option to pay: batching, on this network, in this asset,
 * cheapest first. Asset comparison ignores case because EVM addresses appear in
 * both checksummed and lowercase form.
 */
export function selectGatewayRequirement(
  accepts: readonly PaymentRequirements[],
  network: string,
  asset: string,
): { chosen?: PaymentRequirements; reason?: string } {
  const gateway = accepts.filter(isGatewayRequirement);
  if (gateway.length === 0) {
    return { reason: "the seller does not offer a Gateway (batched) payment option" };
  }
  const matching = gateway.filter(
    (a) => a.network === network && typeof a.asset === "string" && a.asset.toLowerCase() === asset.toLowerCase(),
  );
  if (matching.length === 0) {
    const offered = [...new Set(gateway.map((a) => a.network))].join(", ");
    return { reason: `no Gateway option for ${network} in USDC (seller offers Gateway on: ${offered})` };
  }
  const chosen = matching.reduce((lo, a) => {
    try {
      return BigInt(a.amount) < BigInt(lo.amount) ? a : lo;
    } catch {
      return lo;
    }
  });
  return { chosen };
}

/** Encode the signed payment as the `Payment-Signature` header value. */
export function encodeGatewayPaymentHeader(
  signed: { x402Version: number; payload: unknown },
  required: Pick<PaymentRequired, "resource">,
  accepted: PaymentRequirements,
): string {
  return Buffer.from(
    JSON.stringify({ ...signed, resource: required.resource, accepted }),
  ).toString("base64");
}

export interface GatewaySettlement {
  success?: boolean;
  transaction?: string;
  payer?: string;
  network?: string;
  errorReason?: string;
}

/** Decode the seller's `PAYMENT-RESPONSE` header, if present and well formed. */
export function decodeSettlementHeader(header: string | null): GatewaySettlement | undefined {
  if (!header) return undefined;
  try {
    return JSON.parse(Buffer.from(header, "base64").toString("utf8")) as GatewaySettlement;
  } catch {
    return undefined;
  }
}

/**
 * Everything that touches Circle's client or the chain, behind one small seam so
 * the flow can be tested without a network. `loadGatewaySession` is the real one.
 */
export interface GatewaySession {
  /** CAIP-2 id of the chain, e.g. "eip155:5042002". */
  network: string;
  /** USDC contract on that chain. */
  usdc: string;
  /** The paying EVM address. */
  address: string;
  /** Available Gateway balance in base units, or undefined if it could not be read. */
  availableBalance(): Promise<{ available: bigint; formatted?: string } | undefined>;
  /** Sign one fresh payment for the chosen requirement. */
  sign(requirement: PaymentRequirements, x402Version: number): Promise<{ x402Version: number; payload: unknown }>;
}

/** Build the real session from an EVM private key. Imports Circle's client lazily. */
export async function loadGatewaySession(privateKey: string, chain: string): Promise<GatewaySession> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
    // Never echo the value: it is a secret even when malformed.
    throw new GatewayPaymentError("invalid Gateway key (expected 0x followed by 64 hex characters).");
  }

  let circle: typeof import("@circle-fin/x402-batching/client");
  let accounts: typeof import("viem/accounts");
  try {
    circle = await import("@circle-fin/x402-batching/client");
    accounts = await import("viem/accounts");
  } catch {
    throw new GatewayPaymentError(
      "paying a Gateway seller needs @circle-fin/x402-batching and viem, which are optional " +
        "dependencies and are not installed. Install them (npm install @circle-fin/x402-batching viem) and retry.",
    );
  }

  const config = (circle.CHAIN_CONFIGS as Record<string, (typeof circle.CHAIN_CONFIGS)[keyof typeof circle.CHAIN_CONFIGS]>)[chain];
  if (!config) {
    throw new GatewayPaymentError(
      `unknown Gateway chain "${chain}". Examples: arcTestnet, baseSepolia, arc.`,
    );
  }
  const usdc = config.tokens.USDC?.address;
  if (!usdc) throw new GatewayPaymentError(`chain "${chain}" has no USDC in Circle's configuration.`);

  const key = privateKey as `0x${string}`;
  const account = accounts.privateKeyToAccount(key);
  const scheme = new circle.BatchEvmScheme(account);
  const client = new circle.GatewayClient({ chain: chain as never, privateKey: key });

  return {
    network: `eip155:${config.chain.id}`,
    usdc,
    address: account.address,
    async availableBalance() {
      try {
        const b = await client.getBalances();
        return { available: b.gateway.available, formatted: b.gateway.formattedAvailable };
      } catch {
        return undefined;
      }
    },
    sign: (requirement, x402Version) =>
      scheme.createPaymentPayload(x402Version, requirement as never) as Promise<{ x402Version: number; payload: unknown }>,
  };
}

export interface GatewayPayInput {
  url: string;
  method: string;
  /** Present only for methods that carry a body. */
  body?: string;
  required: PaymentRequired;
  /** Ceiling in base units. A price above it is refused before signing. */
  maxAmount: bigint;
  session: GatewaySession;
  fetchImpl?: typeof fetch;
}

export interface GatewayPayOutcome {
  chosen: PaymentRequirements;
  price: bigint;
  payer: string;
  response: Response;
  text: string;
  settlement: GatewaySettlement | undefined;
  extensionResponses: string | null;
}

/**
 * Pay one Gateway requirement. Order is the safety property: select, check the
 * ceiling, check the balance, and only then sign. Nothing is retried, because a
 * signed Gateway authorization is single-use and a blind retry after an unknown
 * outcome could pay twice.
 */
export async function payGateway(input: GatewayPayInput): Promise<GatewayPayOutcome> {
  const { required, session, maxAmount } = input;
  const doFetch = input.fetchImpl ?? fetch;

  const { chosen, reason } = selectGatewayRequirement(required.accepts ?? [], session.network, session.usdc);
  if (!chosen) throw new GatewayPaymentError(reason ?? "no payable Gateway option");

  let price: bigint;
  try {
    price = BigInt(chosen.amount);
  } catch {
    throw new GatewayPaymentError(`the seller's price is not an integer (${String(chosen.amount)}). Nothing was signed.`);
  }
  if (price < 0n) throw new GatewayPaymentError("the seller's price is negative. Nothing was signed.");
  if (price > maxAmount) {
    throw new GatewayPaymentError(
      `Refused: price ${price} exceeds --max ${maxAmount} (base units). Nothing was signed.`,
    );
  }

  const balance = await session.availableBalance();
  if (balance && balance.available < price) {
    throw new InsufficientGatewayBalanceError(balance.available, price, balance.formatted);
  }

  const signed = await session.sign(chosen, required.x402Version ?? 2);
  const header = encodeGatewayPaymentHeader(signed, required, chosen);

  const hasBody = input.body !== undefined;
  const response = await doFetch(input.url, {
    method: input.method,
    headers: {
      [PAYMENT_SIGNATURE_HEADER]: header,
      ...(hasBody ? { "Content-Type": "application/json" } : {}),
    },
    ...(hasBody ? { body: input.body as string } : {}),
  });
  const text = await response.text();

  return {
    chosen,
    price,
    payer: session.address,
    response,
    text,
    settlement: decodeSettlementHeader(response.headers.get("payment-response")),
    extensionResponses: response.headers.get("extension-responses"),
  };
}

/** Plain-language hint for a rejected Gateway payment, from the response text. */
export function explainGatewayRejection(text: string): string {
  if (/insufficient/i.test(text)) {
    return "The Gateway balance was too low when Circle settled. Deposit more USDC into Gateway and retry.";
  }
  return (
    "A Gateway authorization is single-use. If the response shows a settlement reference, the " +
    "payment may have gone through, so check before retrying."
  );
}
