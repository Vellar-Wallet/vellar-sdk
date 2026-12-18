# Proposed addition to `packages/cli/README.md` (#1060)

> Contributor PRs may only touch `contrib/` (`CONTRIBUTING.md` rule 3).
> Replace the `### vellar pay <url>` section in `packages/cli/README.md` with
> the text below when integrating `--max-amount` into `packages/cli/src/commands/pay.ts`.

---

### `vellar pay <url>`

Pay for a resource and print the content.

```sh
vellar pay https://vellar-seller-demo.onrender.com/quote \
  --secret-file ~/.vellar/key \
  --max-amount 0.1
```

`--max-amount` is a client-side per-request ceiling in **human-readable asset
units**, mirroring the SDK's `maxAmount` guard documented in
[`website/content/docs/buyers/spend-controls.md`](../../website/content/docs/buyers/spend-controls.md).
The CLI converts `--max-amount` into exact `bigint` base units using the SDK's
decimals-aware `maxAmount` helper (defaulting to `--decimals 7`, the Stellar
Asset Contract standard, so `--max-amount 0.1` becomes `1_000_000n` base units;
fractional digits beyond `--decimals` are truncated toward zero so the CLI
never authorizes more than typed).

If the quoted price exceeds `--max-amount`, the CLI refuses to proceed before
signing and surfaces the same `MaxAmountExceededError` semantics as the SDK
(reporting the required base units, your ceiling, and the asset contract id,
and exiting with code `1`). Nothing is signed and nothing is spent.

For custom-precision tokens, pass `--decimals <n>` alongside `--max-amount`:

```sh
vellar pay https://example.test/paid \
  --secret-file ~/.vellar/key \
  --max-amount 2.5 \
  --decimals 2
```

| Flag | Meaning | Default |
| --- | --- | --- |
| `--max-amount <amount>` | Hard per-request ceiling in human-readable asset units (mirrors SDK `maxAmount`). Mutually exclusive with `--max`. | *(unset; falls back to `--max`)* |
| `--decimals <n>` | Asset decimals used to convert `--max-amount` into base units | `7` |
| `--max <amount>` | Hard per-request ceiling in raw base units (legacy / explicit base-unit form; mutually exclusive with `--max-amount`) | `10000000` |

> **Remember:** `--max-amount` is a client-side guard against an over-charging
> seller — not the durable budget. The durable budget is the on-chain
> spending-limit policy attached to the signing key. See
> [Spend Controls](../../website/content/docs/buyers/spend-controls.md).
