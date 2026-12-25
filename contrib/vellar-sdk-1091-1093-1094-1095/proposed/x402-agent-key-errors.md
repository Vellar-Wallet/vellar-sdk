# x402 and Agent-Key Error Index

> Every typed error the x402 payment path and the agent-key facade can throw,
> with the condition that triggers it and the enforcement layer that raises it.
> For retry guidance and facilitator string codes, see
> [Error Codes](./error-codes.md).

This page is narrower than [Error Codes](./error-codes.md): it lists only the
error classes declared in `src/x402*.ts` and `src/agents-facade.ts`, and it is
checked against the source in CI, so a new class in that family cannot ship
without an entry here.

## The three enforcement layers

Each error is raised by one of three layers. Which one tells you whether
anything was signed, submitted, or charged.

| Layer | Where it runs | What it means for your payment |
| --- | --- | --- |
| `client` | Inside the SDK, before anything is signed or sent | Nothing was signed. Nothing moved. Fix the input or the config. |
| `facilitator` | At the facilitator's `/verify` or `/settle`, including its re-simulation of the payment | The payment was refused or failed during settlement. Read the reason before retrying. |
| `on-chain` | On the Stellar network, after submission | The transaction reached the chain and failed. Fees were charged. |

The on-chain spending-limit policy runs inside `__check_auth`, and the
facilitator re-simulates the payment before it submits anything. A payment the
policy would refuse therefore fails at the facilitator's verify step and
surfaces as `PaymentRejectedError` (layer `facilitator`), not as an on-chain
failure. See
[Re-simulation, not signature validation](../x402.md#re-simulation-not-signature-validation)
and [Spend Controls](../buyers/spend-controls.md).

## Index

| Error | Layer | Triggering condition | Source |
| --- | --- | --- | --- |
| `X402NotConfiguredError` | client | `wallet.x402` used with no `x402` config, or `rpcUrl` missing, empty, or unparseable, or the config has no smart-account `signer` or `simulationSourceAccount`. Also thrown by `assertX402Available` when the resolved `vellar-sdk` version is below the x402 minimum. | [x402-types.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-types.ts) |
| `MaxAmountExceededError` | client | The cheapest allowed option asks for more than `maxAmount`. Nothing is signed. | [x402-types.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-types.ts) |
| `DisallowedAssetError` | client | No sponsored option on your network is in `allowedAssets`. | [x402-types.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-types.ts) |
| `NoUsablePaymentOptionError` | client | No `exact` option on your network, no option declares `areFeesSponsored: true`, the 402 has no or a malformed `PAYMENT-REQUIRED` header, or the network is unknown. | [x402-types.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-types.ts) |
| `InvalidRequirementsError` | client | A requirement's `amount` is not a digits-only integer string. | [x402-types.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-types.ts) |
| `CatalogEntryUnverifiableError` | client | The resource URL can never be verified (http scheme, loopback host, or a route template), so the SDK refuses before paying. | [x402-types.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-types.ts) |
| `AuthEntryMismatchError` | client | The auth entry returned by the RPC simulation does not match the payment that was cleared (contract, function, from, to, or amount). The SDK refuses to sign it. | [x402-auth-entry.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-auth-entry.ts) |
| `CapabilityDeniedError` | client | The signer's capability rules do not permit the requested action on the requested contract. | [x402-signer-capabilities.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-signer-capabilities.ts) |
| `InvalidCapabilityRuleError` | client | A capability rule names a resource type or action that is not a plausible contract id or Soroban symbol. Thrown at signer construction. | [x402-signer-capabilities.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-signer-capabilities.ts) |
| `BudgetAttributeDeniedError` | client | A payment matches no `budgetAttributes` rule, or exceeds the matching rule's per-payment or per-period ceiling. | [x402-budget-attributes.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-budget-attributes.ts) |
| `InvalidBudgetAttributeRuleError` | client | A budget rule has a malformed merchant, an hour bound outside 0 to 23, a day outside 0 to 6, or a non-positive `maxAmount` or `periodMaxAmount`. Also thrown by the fee and spend-window helpers on invalid input. | [x402-budget-attributes.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-budget-attributes.ts) |
| `RequestSigningUnavailableError` | client | Facilitator request signing was configured, but the runtime has no WebCrypto `subtle` API. | [x402-request-auth.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-request-auth.ts) |
| `InvalidSigningConfigError` | client | Facilitator request signing was configured with an empty `keyId` or `secret`. | [x402-request-auth.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-request-auth.ts) |
| `AgentsNotConfiguredError` | client | `wallet.agents` used with no `agentKeys` runtime in `createVellarWallet`. | [agents-facade.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/agents-facade.ts) |
| `InvalidAgentInputError` | client | `wallet.agents.mint` or `revoke` got a public key that is not ed25519, no grants, a grant with no policies, a non-contract token or policy id, or an `expiresAt` in the past. | [agents-facade.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/agents-facade.ts) |
| `PaymentRejectedError` | facilitator | The facilitator refused the payment at verify, for example because re-simulation hit the on-chain spending-limit policy. Carries the reason. | [x402-types.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-types.ts) |
| `FeeExceedsMaximumError` | facilitator | The facilitator refused with `fee_exceeds_maximum`: the fee is above its `MAX_TX_FEE_STROOPS` ceiling. | [x402-client.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-client.ts), [x402-types.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-types.ts) |
| `SettlementFailureError` | facilitator | Base class for typed settle failures. Carries `errorReason` and a `retryable` flag. | [x402-guards.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-guards.ts) |
| `SettlementSubmissionFailedError` | facilitator | Settle failed before submission (`settle_exact_stellar_transaction_submission_failed`). Nothing was spent, so a retry is safe. | [x402-guards.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-guards.ts) |
| `SettlementVerificationFailedError` | facilitator | Settle-time verification failed (`settle_exact_stellar_transaction_verification_failed`). Never retry. | [x402-guards.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-guards.ts) |
| `SettlementInvalidSignatureError` | facilitator | The signature was invalid (`settle_exact_stellar_invalid_signature`). Never retry. | [x402-guards.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-guards.ts) |
| `SettlementAmountMismatchError` | facilitator | The settled amount did not match the requirement (`settle_exact_stellar_amount_mismatch`). Never retry. | [x402-guards.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-guards.ts) |
| `SettlementAlreadySettledError` | facilitator | The payload was already settled, a replay (`settle_exact_stellar_already_settled`). Never retry. | [x402-guards.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-guards.ts) |
| `SettlementTransactionFailedError` | on-chain | The transaction was submitted and failed on-chain (`settle_exact_stellar_transaction_failed`). Fees were charged. Never retry. | [x402-guards.ts](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/src/x402-guards.ts) |

> **Note:** `FeeExceedsMaximumError` is declared twice, in `x402-client.ts`
> (the class the client throws, with a `reason` field) and in `x402-types.ts`.
> Both are listed so the CI check tracks either one.

## Adding a new error to this family

A new error class in `src/x402*.ts` or `src/agents-facade.ts` needs a row here
in the same pull request. CI fails otherwise. See `CONTRIBUTING.md`.

## Next steps

- [Error Codes](./error-codes.md): retry guidance and facilitator codes
- [x402 Agentic Payments](../x402.md)
- [Agent Keys](../agent-tooling/agent-keys.md)
- [Spend Controls](../buyers/spend-controls.md)
