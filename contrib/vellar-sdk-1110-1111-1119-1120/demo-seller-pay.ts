// SDK-native helper for the documented "pay the deployed demo seller" flow
// (website/content/docs/facilitator.md, "Paying the deployed demo seller").
// Goes through the SDK's own `wallet.x402.fetch` — no bespoke HTTP/XDR code.

import type { X402Client, X402PayOptions, X402Response } from "../../src/x402-types";

/** The live demo seller's quote endpoint, as documented in facilitator.md. */
export const DEMO_SELLER_URL = "https://vellar-seller-demo.onrender.com/quote";

/** Any object exposing the `wallet.x402` facade (the real wallet handle qualifies). */
export interface WalletWithX402 {
  x402: X402Client;
}

export interface PayDemoSellerOptions extends X402PayOptions {
  /** Override for testing; defaults to the real deployed demo seller. */
  url?: string;
  /** Query params appended to the quote URL (e.g. `topic`). */
  query?: Record<string, string>;
}

/**
 * Pays the deployed demo seller via `wallet.x402.fetch`, inheriting every
 * standard x402 guard (`maxAmount`, `allowedAssets`, pre-settlement rejection)
 * documented on `X402Client.fetch` (#1119) — this function adds no guard logic
 * of its own, it only wires the URL and forwards options.
 */
export async function payDemoSeller(
  wallet: WalletWithX402,
  opts: PayDemoSellerOptions,
): Promise<X402Response> {
  const { url, query, ...payOptions } = opts;
  const base = url ?? DEMO_SELLER_URL;
  const target = query
    ? `${base}?${new URLSearchParams(query).toString()}`
    : base;
  return wallet.x402.fetch(target, payOptions);
}
