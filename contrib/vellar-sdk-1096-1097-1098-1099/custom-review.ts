// #1097: a custom review step built on the two-step payment pattern from
// website/content/docs/advanced.md ("Custom review UI"): preparePayment builds
// and simulates, your UI shows `prepared.review`, and `confirm()` (the only
// call that signs and submits) runs only after the user approves.
//
// Run the mocked version with:
//   npx vitest run contrib/vellar-sdk-1096-1097-1098-1099/custom-review.test.ts

import { formatTokenAmount, type TokenInfo } from "../../src/balances";
import type { PaymentReview } from "../../src/payments";
import {
  createPaymentClient,
  type PaymentClient,
} from "../../src/payments-client";
import {
  RECIPIENT,
  USDC,
  WALLET_C_ADDRESS,
  createMockBackend,
  createMockKit,
  createMockSac,
  isValidStellarAddress,
  type MockBackend,
  type MockKit,
  type MockSac,
} from "./fakes";

export type ReviewDecision = "approve" | "cancel";

/** Your confirmation screen. Resolve with the user's choice. */
export type ReviewPrompt = (review: PaymentReview, summary: string) => Promise<ReviewDecision>;

export type ReviewedPaymentResult =
  | { status: "confirmed"; review: PaymentReview; hash: string }
  | { status: "cancelled"; review: PaymentReview };

/** The text a review screen would show. Amounts are formatted from base units, never floats. */
export function formatReview(review: PaymentReview): string {
  return [
    `Send ${formatTokenAmount(review.amount, review.token.decimals)} ${review.token.symbol}`,
    `From ${review.from}`,
    `To   ${review.to}`,
    `On   ${review.network}`,
  ].join("\n");
}

/**
 * Prepare, show the review, and confirm only on an explicit "approve".
 *
 * - A prepare failure (bad recipient, zero amount, failed simulation) throws
 *   before the prompt is shown.
 * - "cancel" returns `{ status: "cancelled" }`. Nothing is signed or submitted.
 *   Cancelling is a normal outcome, so it is not an error.
 * - A prompt that throws or returns anything other than "approve" or "cancel"
 *   is treated as no approval: the error propagates and nothing is signed.
 * - A confirm failure (dismissed passkey, backend outage) propagates as is.
 */
export async function payWithReview(
  payments: PaymentClient,
  input: { from: string; to: string; token: TokenInfo; amount: bigint },
  prompt: ReviewPrompt,
): Promise<ReviewedPaymentResult> {
  const prepared = await payments.preparePayment(input);
  const decision = await prompt(prepared.review, formatReview(prepared.review));

  if (decision === "cancel") return { status: "cancelled", review: prepared.review };
  if (decision !== "approve") {
    throw new TypeError(`Review prompt returned "${String(decision)}"; expected "approve" or "cancel"`);
  }

  const { hash } = await prepared.confirm();
  return { status: "confirmed", review: prepared.review, hash };
}

/** Simulates a user who looks at the screen for `delayMs` and then decides. */
export function fixedDelayPrompt(decision: ReviewDecision, delayMs = 10): ReviewPrompt & { shown: string[] } {
  const shown: string[] = [];
  const prompt = async (_review: PaymentReview, summary: string) => {
    shown.push(summary);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return decision;
  };
  return Object.assign(prompt, { shown });
}

export interface CustomReviewExampleOptions {
  decision?: ReviewDecision;
  prompt?: ReviewPrompt;
  kit?: MockKit;
  backend?: MockBackend;
  sac?: MockSac;
  to?: string;
  amount?: bigint;
}

/** Runs one reviewed payment against the mock kit, backend and SAC. */
export async function runCustomReviewExample(options: CustomReviewExampleOptions = {}) {
  const kit = options.kit ?? createMockKit();
  const backend = options.backend ?? createMockBackend();
  const sac = options.sac ?? createMockSac();
  const payments = createPaymentClient({
    kit,
    sac,
    backend,
    network: "testnet",
    isValidAddress: isValidStellarAddress,
  });
  const prompt = options.prompt ?? fixedDelayPrompt(options.decision ?? "approve");

  const result = await payWithReview(
    payments,
    {
      from: WALLET_C_ADDRESS,
      to: options.to ?? RECIPIENT,
      token: USDC,
      amount: options.amount ?? 12_500_000n,
    },
    prompt,
  );
  return { result, kitCalls: [...kit.calls], submitted: backend.submitted, transfers: sac.transfers };
}
