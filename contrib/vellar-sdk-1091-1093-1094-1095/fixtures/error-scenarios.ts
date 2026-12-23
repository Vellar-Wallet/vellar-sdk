/**
 * Error-scenario fixtures for the error-producing conditions documented in
 * three docs pages: website/content/docs/x402.md, advanced.md, and
 * buyers/spend-controls.md (#1091, #1093).
 *
 * Each scenario drives a real SDK code path (`trigger`) and names the typed
 * error it must produce (`expected`), or `null` when the page documents an
 * outcome that is deliberately NOT an error (for example the 2x-cap tumbling
 * window). `covers` lists the documented conditions the scenario answers for,
 * as `<page>::<label>` keys.
 *
 * Coverage tracking (#1093): `../doc-conditions.ts` extracts every distinct
 * error-producing condition from the three pages (each row of an error table
 * whose first header cell is "Error", plus every `SomethingError` identifier
 * the page mentions) and `../doc-conditions.test.ts` fails when a condition
 * has no scenario in `covers`, or when a `covers` key names a condition the
 * pages no longer document. It runs under `npm test` and as its own CI step
 * (`npx vitest run contrib/vellar-sdk-1091-1093-1094-1095`), so a docs change
 * that adds an error condition without a scenario here fails CI.
 * To fix a failure, add a scenario below (or extend an existing one's
 * `covers`) in the same pull request as the docs change.
 */

import { createVellarWallet, WalletNotReadyError } from "../../../src/client";
import {
  createPasskeyKitConnector,
  PasskeyBrowserRequiredError,
  WalletNetworkMismatchError,
} from "../../../src/passkeykit-connector";
import {
  createPaymentClient,
  createPaymentRetryPolicy,
  FeeSponsorshipConfigError,
  InvalidRecipientError,
} from "../../../src/payments-client";
import { InvalidAmountError } from "../../../src/payments";
import { createMemoryStorageAdapter, createSessionStore } from "../../../src/session";
import {
  decodePaymentRequired,
  extractRejectionReason,
  parseAmount,
  selectRequirements,
  utf8ToBase64,
} from "../../../src/x402-guards";
import { FeeExceedsMaximumError, parseFeeExceedsMaximum } from "../../../src/x402-client";
import { createX402Facade } from "../../../src/x402-facade";
import {
  assertValidX402RpcUrl,
  DisallowedAssetError,
  InvalidRequirementsError,
  MaxAmountExceededError,
  NoUsablePaymentOptionError,
  PaymentRejectedError,
  X402NotConfiguredError,
  type PaymentRequired,
  type PaymentRequirements,
} from "../../../src/x402-types";
import type { TokenInfo } from "../../../src/balances";

export type DocPage = "x402.md" | "advanced.md" | "buyers/spend-controls.md";

export const DOC_PAGES: readonly DocPage[] = ["x402.md", "advanced.md", "buyers/spend-controls.md"];

export type BuildingBlock =
  | "createVellarWallet"
  | "createPasskeyKitConnector"
  | "createPaymentClient"
  | "createSessionStore";

type ErrorClass = abstract new (...args: never[]) => Error;

export interface ErrorScenario {
  id: string;
  covers: readonly `${DocPage}::${string}`[];
  expected: ErrorClass | null;
  /** Set for advanced.md building-block scenarios (#1091). */
  buildingBlock?: BuildingBlock;
  /** Runs the real SDK code path. Must throw `expected`, or resolve when `expected` is null. */
  trigger: () => unknown;
}

// ── shared fakes ─────────────────────────────────────────────────────────────

export const TOKEN: TokenInfo = { contractId: "CTOKEN", symbol: "XLM", decimals: 7 };
export const USDC = "CUSDC";
export const XLM = "CXLM";

export function fakeKit() {
  return {
    createWallet: async () => ({ keyIdBase64: "key123", contractId: "CWALLET", signedTx: "deploy-xdr" }),
    connectWallet: async () => ({ keyIdBase64: "key123", contractId: "CWALLET" }),
    sign: async (tx: unknown) => tx,
    wallet: undefined,
  };
}

export function fakeBackend() {
  return {
    submitWalletCreation: async () => ({ sessionId: "sess-1" }),
    lookupContractId: async () => ({ contractId: "CWALLET", sessionId: "sess-2" }),
    submitTransaction: async () => ({ hash: "txhash-abc" }),
  };
}

export function fakeSac() {
  return { getSACClient: () => ({ transfer: async () => "built-transfer-xdr" }) };
}

export function wallet(overrides: Partial<Parameters<typeof createVellarWallet>[0]> = {}) {
  return createVellarWallet({
    network: "testnet",
    appName: "Contract Test",
    kit: fakeKit() as never,
    backend: fakeBackend() as never,
    sac: fakeSac() as never,
    isValidAddress: () => true,
    ...overrides,
  });
}

export function connector() {
  return createPasskeyKitConnector({
    kit: fakeKit(),
    backend: fakeBackend(),
    network: "testnet",
    appName: "Contract Test",
  });
}

export function paymentClient(isValidAddress: (a: string) => boolean = (a) => a.startsWith("G")) {
  return createPaymentClient({
    kit: fakeKit(),
    sac: fakeSac(),
    backend: fakeBackend(),
    network: "testnet",
    isValidAddress,
  });
}

export function option(overrides: Partial<PaymentRequirements> = {}): PaymentRequirements {
  return {
    scheme: "exact",
    network: "stellar:testnet",
    amount: "1000000",
    asset: USDC,
    payTo: "GPAYTO",
    maxTimeoutSeconds: 60,
    extra: { areFeesSponsored: true },
    ...overrides,
  } as PaymentRequirements;
}

export function challenge(...accepts: PaymentRequirements[]): PaymentRequired {
  return { x402Version: 2, accepts } as PaymentRequired;
}

/** A facilitator rejection response, shaped like the paid retry the client reads. */
export function rejectedResponse(error: string): Response {
  return new Response(null, {
    status: 402,
    headers: { "PAYMENT-REQUIRED": utf8ToBase64(JSON.stringify({ error })) },
  });
}

/**
 * The client's own rejection branch (x402-client.ts, after the paid retry):
 * fee-ceiling reasons become FeeExceedsMaximumError, everything else
 * PaymentRejectedError carrying the reason. Reproduced from the real helpers
 * because the full path needs a Soroban RPC simulation; the end-to-end replay
 * through createX402Client belongs to the x402.md contract test (#1089).
 */
export function surfaceRejection(res: Response): never {
  const reason = extractRejectionReason(res);
  const feeCeiling = parseFeeExceedsMaximum(reason);
  if (feeCeiling) throw new FeeExceedsMaximumError(feeCeiling.ceilingStroops, reason);
  throw new PaymentRejectedError(`x402 payment was not accepted (HTTP ${res.status}).`, reason);
}

const ownCaip2 = "stellar:testnet";

// ── scenarios ────────────────────────────────────────────────────────────────

export const ERROR_SCENARIOS: readonly ErrorScenario[] = [
  // x402.md + spend-controls.md: client-side guards, nothing signed.
  {
    id: "max-amount-exceeded",
    covers: [
      "x402.md::MaxAmountExceededError",
      "buyers/spend-controls.md::MaxAmountExceededError",
    ],
    expected: MaxAmountExceededError,
    trigger: () => selectRequirements(challenge(option({ amount: "5000000" })), { maxAmount: 1_000_000n }, ownCaip2),
  },
  {
    id: "disallowed-asset",
    covers: ["x402.md::DisallowedAssetError", "buyers/spend-controls.md::DisallowedAssetError"],
    expected: DisallowedAssetError,
    trigger: () =>
      selectRequirements(challenge(option({ asset: XLM })), { maxAmount: 1_000_000n, allowedAssets: [USDC] }, ownCaip2),
  },
  {
    id: "no-usable-option-network",
    covers: ["x402.md::NoUsablePaymentOptionError"],
    expected: NoUsablePaymentOptionError,
    trigger: () =>
      selectRequirements(challenge(option({ network: "stellar:pubnet" })), { maxAmount: 1_000_000n }, ownCaip2),
  },
  {
    id: "no-usable-option-unsponsored",
    covers: ["x402.md::NoUsablePaymentOptionError"],
    expected: NoUsablePaymentOptionError,
    trigger: () =>
      selectRequirements(
        challenge(option({ extra: { areFeesSponsored: false } } as Partial<PaymentRequirements>)),
        { maxAmount: 1_000_000n },
        ownCaip2,
      ),
  },
  {
    id: "no-usable-option-missing-header",
    covers: ["x402.md::NoUsablePaymentOptionError"],
    expected: NoUsablePaymentOptionError,
    trigger: () => decodePaymentRequired(new Response(null, { status: 402 })),
  },
  {
    id: "invalid-requirements-amount",
    covers: ["x402.md::InvalidRequirementsError"],
    expected: InvalidRequirementsError,
    trigger: () => parseAmount("1.5"),
  },
  {
    id: "x402-not-configured",
    covers: ["x402.md::X402NotConfiguredError"],
    expected: X402NotConfiguredError,
    trigger: () =>
      createX402Facade({
        config: undefined,
        resolveSigner: () => {
          throw new Error("unreachable");
        },
      }).fetch("https://api.example.com/paid", { maxAmount: 1n }),
  },
  {
    id: "x402-invalid-rpc-url",
    covers: ["x402.md::X402NotConfiguredError", "x402.md::TypeError"],
    expected: X402NotConfiguredError,
    trigger: () => assertValidX402RpcUrl("not a url"),
  },

  // x402.md + spend-controls.md: facilitator / on-chain policy refusals.
  {
    id: "payment-rejected-policy",
    covers: [
      "x402.md::PaymentRejectedError",
      "buyers/spend-controls.md::PaymentRejectedError",
      "buyers/spend-controls.md::PaymentRejectedError with policy reason",
    ],
    expected: PaymentRejectedError,
    trigger: () => surfaceRejection(rejectedResponse("invalid_exact_stellar_payload_simulation_failed")),
  },
  {
    id: "payment-rejected-token-mismatch",
    covers: ["buyers/spend-controls.md::Session key signs but policy blocks"],
    expected: PaymentRejectedError,
    trigger: () => surfaceRejection(rejectedResponse("invalid_exact_stellar_payload_simulation_failed")),
  },
  {
    id: "fee-exceeds-maximum",
    covers: [],
    expected: FeeExceedsMaximumError,
    trigger: () => surfaceRejection(rejectedResponse("fee_exceeds_maximum: maxTxFeeStroops=500000")),
  },
  {
    id: "tumbling-window-2x-cap",
    covers: ["buyers/spend-controls.md::Up to 2x cap in short window"],
    expected: null,
    trigger: () => selectRequirements(challenge(option()), { maxAmount: 1_000_000n }, ownCaip2),
  },

  // advanced.md: the lower-level building blocks (#1091).
  {
    id: "wallet-not-ready-pay",
    covers: ["advanced.md::WalletNotReadyError"],
    expected: WalletNotReadyError,
    buildingBlock: "createVellarWallet",
    trigger: () => wallet().pay({ to: "GDEST", token: TOKEN, amount: 1n }),
  },
  {
    id: "wallet-not-ready-agents",
    covers: ["advanced.md::WalletNotReadyError"],
    expected: WalletNotReadyError,
    buildingBlock: "createVellarWallet",
    trigger: () =>
      wallet({
        agentKeys: {
          addAgentKey: async () => ({ hash: "h" }),
          removeAgentKey: async () => ({ hash: "h" }),
        } as never,
      }).agents.revoke(`G${"A".repeat(55)}`),
  },
  {
    id: "wallet-not-ready-policies-without-api-url",
    covers: ["advanced.md::WalletNotReadyError"],
    expected: WalletNotReadyError,
    buildingBlock: "createVellarWallet",
    trigger: () => wallet().policies,
  },
  {
    id: "connector-network-mismatch",
    covers: [],
    expected: WalletNetworkMismatchError,
    buildingBlock: "createPasskeyKitConnector",
    trigger: () => connector().signTransaction({ xdr: "AAAA", network: "mainnet" }),
  },
  {
    id: "connector-requires-browser",
    covers: [],
    expected: PasskeyBrowserRequiredError,
    buildingBlock: "createPasskeyKitConnector",
    trigger: () => connector().connectWallet("testnet"),
  },
  {
    id: "payment-client-invalid-recipient",
    covers: [],
    expected: InvalidRecipientError,
    buildingBlock: "createPaymentClient",
    trigger: () => paymentClient().preparePayment({ from: "GFROM", to: "not-an-address", token: TOKEN, amount: 1n }),
  },
  {
    id: "payment-client-self-payment",
    covers: [],
    expected: InvalidRecipientError,
    buildingBlock: "createPaymentClient",
    trigger: () => paymentClient().preparePayment({ from: "GSAME", to: "GSAME", token: TOKEN, amount: 1n }),
  },
  {
    id: "payment-client-non-positive-amount",
    covers: [],
    expected: InvalidAmountError,
    buildingBlock: "createPaymentClient",
    trigger: () => paymentClient().preparePayment({ from: "GFROM", to: "GDEST", token: TOKEN, amount: 0n }),
  },
  {
    id: "payment-client-unsponsored-retry",
    covers: [],
    expected: FeeSponsorshipConfigError,
    buildingBlock: "createPaymentClient",
    trigger: () =>
      createPaymentRetryPolicy().shouldRetry({
        priorSettlement: { feeAccount: "GOTHER" },
        expectedSponsor: "GSPONSOR",
      }),
  },
  {
    id: "session-store-unreadable-storage",
    covers: [],
    expected: null,
    buildingBlock: "createSessionStore",
    trigger: async () => {
      const store = createSessionStore({
        ...createMemoryStorageAdapter(),
        load: async () => {
          throw new Error("storage unavailable");
        },
      });
      await store.getState().restore();
      if (store.getState().status !== "disconnected") {
        throw new Error("restore() must map unreadable storage to disconnected");
      }
    },
  },
];
