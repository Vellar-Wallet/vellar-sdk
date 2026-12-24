// Automates the two documented, headless steps for acquiring testnet USDC
// (website/content/docs/facilitator.md, "Paying the deployed demo seller"):
//   1. Friendbot-fund a fresh (or given) account with testnet XLM.
//   2. changeTrust + pathPaymentStrictReceive against Circle's official
//      testnet USDC issuer, using that XLM.
// Each step throws a distinct, named error so a caller can tell which of the
// two failed (#1111's acceptance criteria).
//
// Note: issue #1112 in this batch (contrib/vellar-sdk-1106-1107-1112-1113/
// combined-funding-setup.ts) independently implements the same documented
// flow for a different assigned persona's issue. Both are separate contrib
// submissions per this repo's "no cross-persona commits" rule; a maintainer
// integrating either should check for overlap with the other before merging
// both.

import {
  Asset,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";

export const TESTNET_USDC = new Asset(
  "USDC",
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
);

export class FriendbotFundingError extends Error {
  constructor(publicKey: string, cause: unknown) {
    super(`Friendbot funding failed for ${publicKey}: ${String(cause)}`);
    this.name = "FriendbotFundingError";
  }
}

export class UsdcAcquisitionError extends Error {
  constructor(publicKey: string, cause: unknown) {
    super(`USDC acquisition (changeTrust/pathPayment) failed for ${publicKey}: ${String(cause)}`);
    this.name = "UsdcAcquisitionError";
  }
}

export interface AcquireTestnetUsdcDeps {
  horizon: Pick<Horizon.Server, "loadAccount" | "submitTransaction">;
  /** Defaults to the real Friendbot HTTP endpoint when omitted. */
  fundWithFriendbot?: (publicKey: string) => Promise<void>;
}

export interface AcquireTestnetUsdcResult {
  keypair: Keypair;
  friendbotTx: void;
  usdcTx: Horizon.HorizonApi.SubmitTransactionResponse;
}

const defaultFriendbot = async (publicKey: string): Promise<void> => {
  const res = await fetch(`https://friendbot.stellar.org?addr=${publicKey}`);
  if (!res.ok) {
    throw new Error(`friendbot responded ${res.status}`);
  }
};

/**
 * Funds a fresh keypair with testnet XLM via Friendbot, then spends some of
 * it to acquire testnet USDC (changeTrust + pathPaymentStrictReceive against
 * Circle's official testnet issuer), exactly as documented in facilitator.md.
 */
export async function acquireTestnetUsdc(
  deps: AcquireTestnetUsdcDeps,
  opts: { usdcAmount?: string; sendMax?: string; keypair?: Keypair } = {},
): Promise<AcquireTestnetUsdcResult> {
  const keypair = opts.keypair ?? Keypair.random();
  const usdcAmount = opts.usdcAmount ?? "0.5";
  const sendMax = opts.sendMax ?? "1000";

  try {
    await (deps.fundWithFriendbot ?? defaultFriendbot)(keypair.publicKey());
  } catch (err) {
    throw new FriendbotFundingError(keypair.publicKey(), err);
  }

  let usdcTx: Horizon.HorizonApi.SubmitTransactionResponse;
  try {
    const account = await deps.horizon.loadAccount(keypair.publicKey());
    const tx = new TransactionBuilder(account, {
      fee: "1000",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.changeTrust({ asset: TESTNET_USDC }))
      .addOperation(
        Operation.pathPaymentStrictReceive({
          sendAsset: Asset.native(),
          sendMax,
          destination: keypair.publicKey(),
          destAsset: TESTNET_USDC,
          destAmount: usdcAmount,
        }),
      )
      .setTimeout(60)
      .build();
    tx.sign(keypair);
    usdcTx = await deps.horizon.submitTransaction(tx);
  } catch (err) {
    throw new UsdcAcquisitionError(keypair.publicKey(), err);
  }

  return { keypair, friendbotTx: undefined, usdcTx };
}
