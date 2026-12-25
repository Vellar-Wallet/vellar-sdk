# Building a Custom Review UI

> A complete, runnable example of a custom payment review screen built on
> `PaymentClient.preparePayment()` — the happy path and a user-cancelled
> confirmation.

`createPaymentClient` (exported from `vellar-sdk`) splits a payment
into two steps on purpose: `preparePayment()` builds and simulates the
transfer and hands back a `review` object plus a `confirm()` function, and
nothing is signed or submitted until your UI calls `confirm()`. That gap is
where a custom review screen lives.

```ts
import { createPaymentClient } from "vellar-sdk";

const paymentClient = createPaymentClient({
  kit,          // PasskeyKitLike
  sac,          // SacClientLike
  backend,      // PaymentSubmitBackend
  network: "testnet",
  isValidAddress,
});
```

## The happy path

```ts
async function payWithReview(input: {
  from: string;
  to: string;
  token: TokenInfo;
  amount: bigint;
}) {
  // 1. Prepare -- builds + simulates. Insufficient balance, a bad recipient,
  //    or a zero amount throw here, before anything is shown to the user.
  const prepared = await paymentClient.preparePayment(input);

  // 2. Show the review. `prepared.review` is plain data (from, to, token,
  //    amount, network) -- render it however your UI needs to.
  const userApproved = await showReviewScreen(prepared.review);

  // 3a. Approved: confirm signs with the passkey and submits.
  if (userApproved) {
    const { hash } = await prepared.confirm();
    return hash;
  }

  // 3b. Cancelled: see "Handling cancellation" below.
  return null;
}
```

`confirm()` is safe to call more than once on the same `prepared` object --
a second call (a double-tap on the confirm button, or a caller awaiting
`confirm()` from two places) returns the exact same in-flight or settled
result instead of signing and submitting again. You never need your own
guard against double-submission for a single `PreparedPayment`.

## Handling cancellation

If the user cancels, your review UI's only job is to **never call
`confirm()`**:

```ts
const userApproved = await showReviewScreen(prepared.review);

if (!userApproved) {
  // That's it. Nothing was signed, nothing was submitted, and there is no
  // open resource (timer, connection, lock) held between preparePayment()
  // returning and now. Dropping `prepared` is a complete cancellation.
  return null;
}
```

This works because `preparePayment()` does the one thing that can fail or
cost anything up front -- building and simulating the transfer against the
network -- and then returns a plain, inert object. Signing
(`kit.sign`) and submission (`backend.submitTransaction`) only happen
inside `confirm()`. A cancelled review never reaches either.

## Full example: review with a cancel button

```tsx
function PaymentReviewModal({
  prepared,
  onDone,
}: {
  prepared: PreparedPayment;
  onDone: (result: { hash: string } | null) => void;
}) {
  const [confirming, setConfirming] = useState(false);

  async function handleConfirm() {
    setConfirming(true);
    try {
      const result = await prepared.confirm();
      onDone(result);
    } finally {
      setConfirming(false);
    }
  }

  function handleCancel() {
    // No cleanup call needed -- see "Handling cancellation" above.
    onDone(null);
  }

  return (
    <Modal>
      <p>Send {formatTokenAmount(prepared.review.amount, prepared.review.token.decimals)}{" "}
         {prepared.review.token.symbol} to {prepared.review.to}</p>
      <Button disabled={confirming} onClick={handleConfirm}>
        {confirming ? "Confirming…" : "Confirm"}
      </Button>
      <Button disabled={confirming} onClick={handleCancel}>
        Cancel
      </Button>
    </Modal>
  );
}
```

For a `maxAmount`/`allowedAssets` rejection that should stop a payment
*before* this review screen ever renders, see
[Rejecting a payment before review](./custom-review-ui-rejections.md).
