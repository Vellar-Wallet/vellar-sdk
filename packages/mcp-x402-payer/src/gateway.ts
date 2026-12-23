// The Circle Gateway rail, and the router that chooses between it and Stellar.
//
// Opt-in. With no Gateway configuration, `bin.ts` never constructs anything in
// this file and the Stellar payer is used directly, byte for byte as before.
//
// Safety properties this file keeps, in the same order the Stellar payer does:
//
//   1. SELECT one option the guards clear: Gateway batching, on the configured
//      chain, in USDC. The seller's price is a claim until it is checked.
//   2. CEILING. The price must be within the caller's max_amount AND the
//      session's remaining Gateway ceiling, both checked before signing.
//   3. BALANCE. A Gateway payment spends a balance deposited beforehand. A
//      shortfall is reported with exact numbers before anything is signed.
//   4. SIGN ONCE. A signed Gateway authorization is single-use and a failed
//      attempt's outcome can be unknown, so there is no retry loop here. The
//      Stellar rail retries because its failures are provably "nothing spent".
//   5. HONEST ACCOUNTING. Debited on confirmed success. If the outcome cannot be
//      known (the seller errored after payment was submitted) it is debited
//      anyway and reported as indeterminate: over-counting only refuses a
//      legitimate payment, under-counting lets the ceiling be exceeded.
//
// What this rail CANNOT do, stated plainly because it is the opposite of the
// smart-account path: Gateway Nanopayments need an EOA and do not support
// contract accounts (ERC-1271). There is no on-chain spending policy behind a
// Gateway payment. The session ceiling here is enforced by this process only, so
// it guards against mistakes and runaway loops and is NOT a security boundary
// against a compromised host.

import { PaymentRejectedError, decodePaymentRequired } from "vellar-sdk/x402-guards";
import type { PayerConfig } from "./config.js";
import type { GatewayConfig } from "./gateway-config.js";
import {
  IndeterminateSettlementError,
  InsufficientGatewayBalanceError,
} from "./errors.js";
import { createMutex, createSpendLedger, type SpendLedger } from "./ledger.js";
import { discardBody, readContent, type FetchLike, type Payer, type PayResult, type QuoteResult, type QuotedOption } from "./payer.js";
import { assertV2Challenge, type X402Challenge, type X402Requirement } from "./protocol.js";

/** `extra.name` Circle puts on a requirement that settles through Gateway. */
export const GATEWAY_BATCH_NAME = "GatewayWalletBatched";

/** True when this requirement settles through Circle Gateway. */
export function isGatewayRequirement(r: X402Requirement): boolean {
  return r.scheme === "exact" && (r.extra as Record<string, unknown> | null | undefined)?.name === GATEWAY_BATCH_NAME;
}

/**
 * Everything that touches Circle's client or the chain, behind one seam so the
 * rail can be tested without a network. `loadGatewaySession` is the real one.
 */
export interface GatewaySession {
  /** CAIP-2 id of the chain, e.g. "eip155:5042002". */
  readonly network: string;
  /** USDC contract on that chain. */
  readonly usdc: string;
  /** The paying EVM address. */
  readonly address: string;
  /** Available Gateway balance in base units, or undefined if it could not be read. */
  availableBalance(): Promise<{ available: bigint; formatted?: string } | undefined>;
  /** Sign one fresh payment for the chosen requirement. */
  sign(requirement: X402Requirement, x402Version: number): Promise<{ x402Version: number; payload: unknown }>;
}

/** Build the real session. Circle's client is imported lazily and is optional. */
export async function loadGatewaySession(gateway: GatewayConfig): Promise<GatewaySession> {
  let circle: typeof import("@circle-fin/x402-batching/client");
  let accounts: typeof import("viem/accounts");
  try {
    circle = await import("@circle-fin/x402-batching/client");
    accounts = await import("viem/accounts");
  } catch {
    throw new Error(
      "Gateway payments need @circle-fin/x402-batching and viem, which are optional dependencies " +
        "and are not installed. Install them alongside vellar-mcp-x402-payer and restart.",
    );
  }

  const chains = circle.CHAIN_CONFIGS as Record<string, { chain: { id: number }; tokens: Record<string, { address: string } | undefined> }>;
  const config = chains[gateway.chain];
  if (!config) {
    throw new Error(
      `Unknown Gateway chain "${gateway.chain}" in VELLAR_X402_GATEWAY_CHAIN. Examples: arcTestnet, baseSepolia, arc.`,
    );
  }
  const usdc = config.tokens.USDC?.address;
  if (!usdc) throw new Error(`Gateway chain "${gateway.chain}" has no USDC in Circle's configuration.`);

  const key = gateway.privateKey as `0x${string}`;
  const account = accounts.privateKeyToAccount(key);
  const scheme = new circle.BatchEvmScheme(account);
  const client = new circle.GatewayClient({ chain: gateway.chain as never, privateKey: key });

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

function describeOption(r: X402Requirement): QuotedOption {
  return {
    asset: r.asset,
    amount: r.amount,
    payTo: r.payTo,
    network: r.network,
    scheme: r.scheme,
    maxTimeoutSeconds: r.maxTimeoutSeconds,
    // Gateway is gasless for the payer, but "sponsored fees" here means the
    // Stellar sense. Reported false so nothing mistakes this for that mechanism.
    feesSponsored: false,
  };
}

function decodeSettlement(header: string | null): { success?: boolean; transaction?: string; payer?: string; errorReason?: string } | undefined {
  if (!header) return undefined;
  try {
    return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
  } catch {
    return undefined;
  }
}

/** Best-effort reason from a rejected response body. Never throws. */
async function readRejectionText(res: Response): Promise<string | undefined> {
  try {
    const text = (await res.text()).slice(0, 500);
    try {
      const j = JSON.parse(text) as { error?: unknown; message?: unknown };
      const msg = typeof j.error === "string" ? j.error : typeof j.message === "string" ? j.message : undefined;
      if (msg) return msg;
    } catch {
      /* not JSON */
    }
    return text || undefined;
  } catch {
    return undefined;
  }
}

/** The Gateway half of the payer. Takes an already-decoded challenge. */
export interface GatewayRail {
  readonly address: string;
  readonly ledger: SpendLedger;
  quote(url: string, challenge: X402Challenge, status: number): QuoteResult;
  pay(url: string, maxAmount: string, challenge: X402Challenge): Promise<PayResult>;
}

export interface GatewayRailDeps {
  config: Pick<PayerConfig, "maxResponseBytes">;
  gateway: Pick<GatewayConfig, "ceiling">;
  session: GatewaySession;
  fetchImpl?: FetchLike;
  /** Injectable for tests; defaults to a fresh ledger holding only the Gateway ceiling. */
  ledger?: SpendLedger;
}

export function createGatewayRail(deps: GatewayRailDeps): GatewayRail {
  const { session, config } = deps;
  const doFetch: FetchLike = deps.fetchImpl ?? ((url, init) => fetch(url, init));
  const ledger = deps.ledger ?? createSpendLedger(new Map([[session.usdc, deps.gateway.ceiling]]));
  // One key, one budget, one payment at a time, same as the Stellar payer.
  const exclusive = createMutex();

  /** The single option we are willing to pay, or a reason there is none. */
  function select(challenge: X402Challenge): { chosen?: X402Requirement; reason?: string } {
    const gateway = challenge.accepts.filter(isGatewayRequirement);
    if (gateway.length === 0) return { reason: "the seller offers no Gateway (batched) payment option" };
    const match = gateway.filter(
      (a) => a.network === session.network && typeof a.asset === "string" && a.asset.toLowerCase() === session.usdc.toLowerCase(),
    );
    if (match.length === 0) {
      const where = [...new Set(gateway.map((a) => a.network))].join(", ");
      return { reason: `no Gateway option for ${session.network} in USDC (the seller offers Gateway on: ${where})` };
    }
    const priced = match.flatMap((a) => {
      try {
        const amount = BigInt(a.amount);
        return amount >= 0n ? [{ a, amount }] : [];
      } catch {
        return []; // a non-integer price is a malformed entry, not a free one
      }
    });
    if (priced.length === 0) return { reason: "the seller's Gateway price is not a valid integer" };
    return { chosen: priced.reduce((lo, c) => (c.amount < lo.amount ? c : lo)).a };
  }

  function quote(url: string, challenge: X402Challenge, status: number): QuoteResult {
    const base = {
      url,
      requiresPayment: true,
      offered: challenge.accepts.map(describeOption),
      status,
      ...(challenge.resource ? { resource: challenge.resource } : {}),
    };
    const { chosen, reason } = select(challenge);
    if (!chosen) return { ...base, payable: false, refusal: reason ?? "no payable Gateway option" };

    const amount = BigInt(chosen.amount);
    const remaining = ledger.remainingFor(session.usdc);
    return {
      ...base,
      selected: describeOption(chosen),
      payable: amount <= remaining,
      ...(amount > remaining
        ? { refusal: `The price ${amount} exceeds this session's remaining Gateway ceiling (${remaining}).` }
        : {}),
      sessionRemaining: remaining.toString(),
    };
  }

  function pay(url: string, maxAmount: string, challenge: X402Challenge): Promise<PayResult> {
    return exclusive(async () => {
      if (!/^\d+$/.test(maxAmount)) {
        throw new PaymentRejectedError("max_amount must be a non-negative integer in base units.");
      }
      const ceiling = BigInt(maxAmount);

      const { chosen, reason } = select(challenge);
      if (!chosen) throw new PaymentRejectedError(`Cannot pay this seller through Gateway: ${reason}.`);

      const price = BigInt(chosen.amount);
      if (price > ceiling) {
        throw new PaymentRejectedError(
          `The price ${price} exceeds max_amount ${ceiling}. Nothing was signed and nothing was spent.`,
        );
      }

      // Session ceiling: checked before the balance and before signing.
      ledger.assertWithinCeiling(session.usdc, price);

      const balance = await session.availableBalance();
      if (balance && balance.available < price) {
        throw new InsufficientGatewayBalanceError(balance.available, price, balance.formatted);
      }

      const signed = await session.sign(chosen, challenge.x402Version);
      const header = Buffer.from(
        JSON.stringify({ ...signed, resource: challenge.resource, accepted: chosen }),
      ).toString("base64");

      const res = await doFetch(url, { method: "GET", headers: { "Payment-Signature": header } });
      const settle = decodeSettlement(res.headers.get("payment-response"));

      if (res.status >= 500) {
        // The seller failed AFTER the payment was submitted. We cannot tell
        // whether Circle settled it, and retrying could pay twice.
        await discardBody(res);
        ledger.record(session.usdc, price);
        throw new IndeterminateSettlementError(
          `the seller returned HTTP ${res.status} after the Gateway payment was submitted`,
          session.usdc,
          price,
          settle?.transaction,
        );
      }

      if (res.status >= 400) {
        // A 4xx on the paid request is a rejection: verification or settlement
        // refused it, so nothing was spent. Not retried, because the signed
        // authorization is single-use and a fresh one is a new decision.
        const detail = settle?.errorReason ?? (await readRejectionText(res));
        throw new PaymentRejectedError(
          `The Gateway payment was not accepted (HTTP ${res.status}${detail ? `: ${detail}` : ""}). Nothing was spent.` +
            (detail && /insufficient/i.test(detail)
              ? " The Gateway balance looks too low: deposit USDC into Gateway and retry."
              : ""),
          detail,
        );
      }

      // Confirmed by a 2xx. Debit exactly once, here and nowhere else.
      ledger.record(session.usdc, price);
      return {
        url,
        paid: true,
        content: await readContent(res, config.maxResponseBytes),
        settlement: {
          transaction: settle?.transaction ?? "",
          payer: settle?.payer ?? session.address,
          asset: chosen.asset,
          amount: price.toString(),
          network: session.network,
        },
        attempts: 1,
        sessionRemaining: ledger.remainingFor(session.usdc).toString(),
        ...(challenge.resource ? { resource: challenge.resource } : {}),
        status: res.status,
      };
    });
  }

  return { address: session.address, ledger, quote, pay };
}

export interface RoutingPayerDeps {
  /** The default rail. Used whenever it can pay. */
  stellar: Payer;
  gateway: GatewayRail;
  config: Pick<PayerConfig, "caip2" | "allowedAssets">;
  fetchImpl?: FetchLike;
}

/**
 * Chooses the rail per resource. Stellar is the default and wins whenever the
 * seller offers an option it can pay; Gateway is used only when the seller offers
 * Gateway and no payable Stellar option. The probe is one unpaid GET, which
 * carries no payment and no signature.
 */
export function createRoutingPayer(deps: RoutingPayerDeps): Payer {
  const { stellar, gateway, config } = deps;
  const doFetch: FetchLike = deps.fetchImpl ?? ((url, init) => fetch(url, init));

  /** What the unpaid probe saw. `undefined` challenge means: not a 402, let Stellar handle it. */
  async function probe(url: string): Promise<{ challenge?: X402Challenge; status: number }> {
    const res = await doFetch(url, { method: "GET" });
    if (res.status !== 402) {
      await discardBody(res);
      return { status: res.status };
    }
    const challenge = assertV2Challenge(decodePaymentRequired(res));
    await discardBody(res);
    return { challenge, status: res.status };
  }

  function useGateway(challenge: X402Challenge): boolean {
    const stellarPayable = challenge.accepts.some(
      (a) => a.network === config.caip2 && a.scheme === "exact" && config.allowedAssets.includes(a.asset),
    );
    return !stellarPayable && challenge.accepts.some(isGatewayRequirement);
  }

  return {
    payerAddress: stellar.payerAddress,

    async quote(url) {
      const { challenge, status } = await probe(url);
      if (!challenge || !useGateway(challenge)) return stellar.quote(url);
      return gateway.quote(url, challenge, status);
    },

    async pay(url, maxAmount) {
      const { challenge } = await probe(url);
      if (!challenge || !useGateway(challenge)) return stellar.pay(url, maxAmount);
      return gateway.pay(url, maxAmount, challenge);
    },
  };
}

/**
 * One ledger view over the Stellar ledger and the Gateway ledger, so the existing
 * session-spend tool reports both. Calls are routed by asset id: the Gateway
 * asset is an EVM address and the Stellar assets are Soroban contract ids, so
 * the two sets cannot collide. Each underlying ledger still enforces its own
 * ceiling; nothing here pools or shares them.
 */
export function mergeLedgers(primary: SpendLedger, secondary: SpendLedger, secondaryAsset: string): SpendLedger {
  const pick = (asset: string): SpendLedger => (asset === secondaryAsset ? secondary : primary);
  return {
    assertWithinCeiling: (asset, amount) => pick(asset).assertWithinCeiling(asset, amount),
    record: (asset, amount) => pick(asset).record(asset, amount),
    remainingFor: (asset) => pick(asset).remainingFor(asset),
    snapshot: () => [...primary.snapshot(), ...secondary.snapshot()],
  };
}
