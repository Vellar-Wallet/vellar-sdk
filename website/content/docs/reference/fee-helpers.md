# Fee Helpers Reference

> A map from each fee-related export in `src/x402-budget-attributes.ts` to the
> exact section of [fees.md](./fees.md) it implements, and how CI keeps the two
> in sync.

[fees.md](./fees.md) documents two tables by hand: the real measured
`fee_charged` ranges, and the suggested `MAX_TX_FEE_STROOPS` ceilings derived
from them. The SDK ships the same numbers as code so an operator can compute a
suggestion instead of copying it from prose. This page is the explicit mapping
between the two, so a change on either side is easy to find and update in the
same pull request.

## The mapping

| fees.md section | SDK export | What it is |
| --- | --- | --- |
| [Real measured fee_charged values](./fees.md#real-measured-fee_charged-values) | `MEASURED_MAX_TX_FEE_STROOPS` | The measured `{ low, high }` stroop range per payment type, as a `Readonly<Record<MeasuredFeePaymentType, { low: bigint; high: bigint }>>`. |
| [Suggesting a safe ceiling for smart-account traffic](./fees.md#suggesting-a-safe-ceiling-for-smart-account-traffic) | `suggestMaxTxFeeStroops(paymentType)` | Returns `MEASURED_MAX_TX_FEE_STROOPS[paymentType].high * 2n` — the measured upper bound with 2x headroom for the bid running above the charge. |
| Both tables' row labels | `MeasuredFeePaymentType` | The payment-type union both tables are keyed by: `"exact-classic" \| "exact-policy-governed" \| "upto-smart-account"`. |

## Worked example

```ts
import { suggestMaxTxFeeStroops } from "vellar-sdk";

suggestMaxTxFeeStroops("exact-classic");         // 57_422n
suggestMaxTxFeeStroops("exact-policy-governed"); // 171_998n
suggestMaxTxFeeStroops("upto-smart-account");    // 79_898n
```

These are exactly the values in fees.md's suggested-ceiling table. If you ever
see a different number from this function than what fees.md documents, one of
the two has drifted — see "Keeping this in sync" below.

## Keeping this in sync

`scripts/check-fee-sync.mjs` (run in CI as `npm run check:fee-sync`) parses
both of fees.md's tables and compares them against the real
`MEASURED_MAX_TX_FEE_STROOPS` / `suggestMaxTxFeeStroops()` output. It fails the
build when fees.md and the SDK constants disagree — for example, when a
measurement is refreshed in `src/x402-budget-attributes.ts` but fees.md's
tables are not updated in the same pull request, or vice versa. Run it
locally with:

```sh
node scripts/check-fee-sync.mjs
```

See [CONTRIBUTING.md](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/CONTRIBUTING.md#keeping-docs-and-sdk-constants-in-sync)
for the full list of doc/constant pairs this applies to.

## Next steps

- [Fees and Sponsorship](./fees.md)
- [Conformance](./conformance.md)
