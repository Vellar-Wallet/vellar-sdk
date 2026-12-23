# Runnable examples: agent x402 flow, custom review UI, non-browser sessions, manual wiring

Four runnable contrib examples for patterns that `website/content/docs/` only
shows as short snippets. Each one runs end to end against mocks: no passkey
ceremony, no facilitator, no RPC, no funds. Each has a test file that runs it
as part of `npm test`.

```sh
npx vitest run contrib/vellar-sdk-1096-1097-1098-1099
```

| Issue | Example | What it shows | Related page |
| --- | --- | --- | --- |
| #1096 | [`agent-x402-flow.ts`](agent-x402-flow.ts) | `wallet.agents.mint` with a spending-limit policy grant, then `createSessionKeySigner` from that key, then a settled `wallet.x402.fetch` | Complete flow doc page, [#1050](https://github.com/Vellar-Wallet/vellar-sdk/issues/1050) |
| #1097 | [`custom-review.ts`](custom-review.ts) | A custom review step on `preparePayment` and `confirm`, covering both approve and user-cancel | Custom review UI doc page, [#1132](https://github.com/Vellar-Wallet/vellar-sdk/issues/1132) |
| #1098 | [`session-store-adapters.ts`](session-store-adapters.ts) | A file-backed adapter and a serialized in-memory adapter for `createSessionStore`, with a session surviving a simulated process restart | Non-browser adapter test, [#1008](https://github.com/Vellar-Wallet/vellar-sdk/issues/1008) |
| #1099 | [`manual-wiring.ts`](manual-wiring.ts) | `createPasskeyKitConnector`, `createPaymentClient` and `createSessionStore` wired by hand: create, connect, prepare, confirm | Manual wiring doc page, [#1012](https://github.com/Vellar-Wallet/vellar-sdk/issues/1012) |

[`fakes.ts`](fakes.ts) holds the shared mocks: a PasskeyKit-shaped kit, the
wallet backend, a SAC client, and `withMockWebAuthnContext`, which sets up
just enough `window` and `navigator.credentials` for the connector's browser
check to pass in Node.

## #1096: mint through a settled x402 payment

`createAgentFlow()` builds the wallet the way an agent host would. The agent
keypair is generated first, its `createSessionKeySigner` goes into the `x402`
config, and `mint()` attaches the key with a
`{ token: USDC, policies: [spendingLimit] }` grant.
`runAgentFlowExample()` runs mint and pay once and returns the settlement.

- `installOfflineSorobanRpc()` stands in for `AssembledTransaction.build` and
  `getLatestLedger`. The fake simulation still returns a real unsigned V1 auth
  entry, so the SDK's auth-entry invocation check and the real signer both run.
- `createMockSeller()` is the seller and its facilitator. It verifies the
  ed25519 signature over the auth-entry preimage. It also checks that the key
  is still a signer, that the token is granted, that every policy in the grant
  co-signed, and that the amount fits the remaining policy budget. Only then
  does it settle.
- Failure modes covered: budget exhausted (`PaymentRejectedError`), price
  above `maxAmount` (`MaxAmountExceededError`, nothing sent to the
  facilitator), revoked key, key never minted, mint before connect, and a past
  `expiresAt`.

## #1097: custom review UI

`payWithReview(payments, input, prompt)` returns `{ status: "confirmed", hash }`
or `{ status: "cancelled" }`. A cancel is a normal outcome, so it does not
throw, and nothing is signed or submitted. `fixedDelayPrompt()` simulates the
user. `formatReview()` builds the review text with `formatTokenAmount`, so
amounts are never converted to floats. Failure modes covered: an invalid
recipient, a zero amount, and a failed simulation all reject before the prompt
is shown. A prompt that throws or returns an unknown value counts as no
approval. A passkey dismissal or submit failure after approval propagates.

## #1098: createSessionStore outside a browser

- `createFileStorageAdapter(path)` follows the same contract as the SDK's
  `createWebStorageAdapter`. A missing file loads as `null`, and so does
  well-formed JSON that is not a session. Corrupt JSON throws, which
  `restore()` turns into `"disconnected"`. Writes go to a temp file and are
  then renamed into place.
- `createSerializedMemoryAdapter(cell)` stores a JSON string in a shared cell
  (a stand-in for a KV row or Redis key). Unlike `createMemoryStorageAdapter`,
  two stores share state only through serialization.
- `runRestartDemo(makeAdapter)` simulates three processes. The first starts a
  session and records activity. The second restores the session and logs out.
  The third restores and finds nothing.

## #1099: manual wiring

`createManualWallet()` builds what `createVellarWallet` builds, from the three
lower-level exports. The connector and the payment client share the kit, and
the session store holds the connected session. `runManualWiringExample()` runs
create, disconnect, connect, prepare and confirm, and records the kit calls.
Failure modes covered: preparing before connect (`WalletNotReadyError`), no
WebAuthn context (`PasskeyBrowserRequiredError`), an invalid recipient, a zero
amount, a dismissed passkey, a backend outage, a failed create, and a network
mismatch.

## Finding: wallet.x402.fetch always throws on dev

`assertCatalogEntryVerifiable` in `src/x402-client.ts` passes the object that
`classifyCatalogEntryUrl` returns into an `if (reason)` check. An object is
always truthy, so every `wallet.x402.fetch` and `createX402Client().fetch`
throws `CatalogEntryUnverifiableError`, even for an `https` URL.
`npm run typecheck` reports it as
`Type '{ verifiable: true; }' is not assignable to type 'CatalogEntryUnverifiableReason | undefined'`.
The bug also causes 13 of the 15 failures in `src/x402-client.test.ts` and all
3 in `src/agents-x402-enforcement.test.ts`.

[`proposed/x402-catalog-guard.patch`](proposed/x402-catalog-guard.patch) fixes
it with a two-line change. The patch applies cleanly to `dev` (`git apply`).
Until it lands, `agent-x402-flow.test.ts` uses a test-scoped `vi.mock` shim. The
shim turns itself off once the source no longer contains the bug, and this
suite passes with and without the patch.
