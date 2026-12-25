# Rejecting a Payment Before Review

> How a custom review UI built on `preparePayment()` should enforce a
> `maxAmount` or `allowedAssets` policy so a disallowed payment never reaches
> the review screen at all.

[Building a custom review UI](./custom-review-ui.md) covers the happy path
and cancellation once `preparePayment()` has already been called. This page
covers the step *before* that: deciding whether to call `preparePayment()`
in the first place.

## Why this check belongs before `preparePayment()`, not inside the review screen

`PaymentClient.preparePayment()` has no `maxAmount` or `allowedAssets`
concept of its own -- it builds and simulates exactly the transfer it's
given. Those budget/asset guardrails are a caller-side policy decision, and
the right place to apply them is **before** you call `preparePayment()` at
all. If you only check after the review screen renders, the user has
already seen a review for a payment your own policy was never going to
allow -- confusing at best, and a bad habit if that check is ever skipped by
a different call site.

`vellar-sdk` already has typed errors for exactly this shape of rejection,
used by the x402 buyer flow's own requirement-selection step
(`selectRequirements` in `vellar-sdk/x402-guards`):

- `MaxAmountExceededError` -- the requested amount exceeds a caller-supplied
  ceiling.
- `DisallowedAssetError` -- the requested asset isn't in a caller-supplied
  allowlist.

A custom review UI can reuse the same two error types for its own
pre-`preparePayment()` check, even outside the x402 flow, so every
"rejected before review" path in your app surfaces a consistent error
shape.

## Example

```ts
import { createPaymentClient, MaxAmountExceededError, DisallowedAssetError } from "vellar-sdk";

interface ReviewPolicy {
  maxAmount: bigint;
  allowedAssets?: string[];
}

function assertWithinPolicy(
  input: { token: TokenInfo; amount: bigint },
  policy: ReviewPolicy,
): void {
  if (policy.allowedAssets && !policy.allowedAssets.includes(input.token.symbol)) {
    throw new DisallowedAssetError(input.token.symbol, policy.allowedAssets);
  }
  if (input.amount > policy.maxAmount) {
    throw new MaxAmountExceededError(input.amount, policy.maxAmount, input.token.symbol);
  }
}

async function payWithPolicy(
  input: { from: string; to: string; token: TokenInfo; amount: bigint },
  policy: ReviewPolicy,
) {
  // Checked BEFORE preparePayment() -- a rejection here never shows a
  // review screen, never simulates a transfer, and never touches the
  // network.
  assertWithinPolicy(input, policy);

  const prepared = await paymentClient.preparePayment(input);
  const userApproved = await showReviewScreen(prepared.review);
  return userApproved ? prepared.confirm() : null;
}
```

## Surfacing the rejection in your UI

Both errors carry enough structured detail to build a specific message
without string-matching on `error.message`:

```ts
try {
  await payWithPolicy(input, policy);
} catch (err) {
  if (err instanceof MaxAmountExceededError) {
    showError(
      `This payment of ${err.required} ${err.asset} exceeds your limit of ${err.maxAmount} ${err.asset}.`,
    );
  } else if (err instanceof DisallowedAssetError) {
    showError(
      `${err.asset} isn't an allowed asset for this flow. Allowed: ${err.allowedAssets.join(", ")}.`,
    );
  } else {
    throw err;
  }
}
```

Because this check runs before `preparePayment()`, neither error path
leaves anything to clean up: no transfer was built, nothing was simulated,
and no review screen was ever shown.
