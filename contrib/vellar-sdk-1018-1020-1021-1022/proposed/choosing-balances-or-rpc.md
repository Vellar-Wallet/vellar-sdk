# Balances or RPC: which subpath to import

Two subpaths cover token balances, and they split on one question: **does this
code talk to the network?**

- `vellar-sdk/balances` is pure. It formats amounts and aggregates reads through a
  reader you supply. It has no dependencies and bundles to about 1 KB minified.
- `vellar-sdk/rpc` is the network side. Its balance reader calls Soroban RPC, so it
  pulls in `@stellar/stellar-sdk`.

Pick by what your code does, not by what sounds closest. Each snippet below shows
only the imports it adds; imports from earlier snippets carry over.

## Decision guide

| I want to... | Import from | Use |
| --- | --- | --- |
| Show a balance I already fetched elsewhere | `vellar-sdk/balances` | `formatTokenAmount` |
| Fetch one live balance from Soroban RPC | `vellar-sdk/rpc` | `createRpcBalanceReader` |
| Read XLM without looking up its contract id | `vellar-sdk/rpc` | `nativeToken` |
| Show a wallet's holdings across several assets | `vellar-sdk/balances` | `createBalanceService` |
| Fetch several assets at once and survive one failing | `vellar-sdk/balances` | `fetchBalancesBatch` |
| Build a custom aggregation service over an indexer or cache | `vellar-sdk/balances` | `createBalanceService` |

A live holdings screen uses both: the reader comes from `vellar-sdk/rpc` and the
service that aggregates it comes from `vellar-sdk/balances`. Everything else uses
exactly one subpath.

If you already import the root `vellar-sdk`, `formatTokenAmount` and
`createBalanceService` are re-exported there. The RPC reader is not: it is only
available from `vellar-sdk/rpc`.

## Display a balance you already have

You have a raw amount, from your backend, an indexer, or a previous read, and
only need to render it. Use `vellar-sdk/balances`. No network code is involved and
`@stellar/stellar-sdk` stays out of your bundle.

```ts
import { formatTokenAmount } from "vellar-sdk/balances";

const raw = 125_000_000n; // fetched elsewhere, in the token's smallest unit
const label = `${formatTokenAmount(raw, 7)} XLM`; // "12.5 XLM"
```

`formatTokenAmount` never rounds and trims trailing zeros. It throws a
`RangeError` if `decimals` is negative or not an integer.

## Fetch a live balance from RPC

You need the current on-chain balance. Use `vellar-sdk/rpc`. The reader simulates
the token contract's `balance(id)`, so it needs no signature and no fee, and it
works for both `G...` and `C...` holders.

```ts
import { createRpcBalanceReader, nativeToken } from "vellar-sdk/rpc";

const networkPassphrase = "Test SDF Network ; September 2015";
const holder = "GAN5MFH3GGAWH2UTO5DDOMDRQK6E32CE2GPAMPQT6KEHEPNHVBKJEF6A";

const reader = createRpcBalanceReader({
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase,
});
const xlm = nativeToken(networkPassphrase);

const stroops = await reader.getTokenBalance(xlm.contractId, holder);
```

`rpcUrl` is validated when the reader is created, so a malformed value fails
immediately rather than on the first read. It must be an `https` URL.

## Show holdings across several assets

You are rendering a wallet. Give `createBalanceService` a reader and the list of
assets. `getBalances` reads the configured assets and rejects if any read fails.
`getBalancesBatch` takes the assets per call and reports each one separately, so
a single failing asset does not blank the whole screen.

```ts
import { createBalanceService } from "vellar-sdk/balances";
// plus formatTokenAmount, createRpcBalanceReader and nativeToken, imported above

const networkPassphrase = "Test SDF Network ; September 2015";
const holder = "GAN5MFH3GGAWH2UTO5DDOMDRQK6E32CE2GPAMPQT6KEHEPNHVBKJEF6A";
const xlm = nativeToken(networkPassphrase);

const service = createBalanceService(
  createRpcBalanceReader({ rpcUrl: "https://soroban-testnet.stellar.org", networkPassphrase }),
  [xlm],
);

const results = await service.getBalancesBatch(holder, [xlm]);
for (const result of results) {
  console.log(result.success ? formatTokenAmount(result.amount, xlm.decimals) : result.error);
}
```

Results come back in request order, and each carries its `contractId`, so you can
also index them by asset. A batch is limited to `MAX_BATCH_BALANCE_SIZE` (32)
assets. It is one service call, not one network call: each asset is still its own
read underneath.

## Build a custom aggregation service

Your balances come from somewhere other than Soroban RPC: an indexer, a cache, a
backend of your own. Implement `BalanceReader` and hand it to
`createBalanceService`. You get the same aggregation, batching, and failure
handling without importing `vellar-sdk/rpc` or `@stellar/stellar-sdk` at all.

```ts
import type { BalanceReader } from "vellar-sdk/balances";
// plus createBalanceService, imported above

const indexerReader: BalanceReader = {
  async getTokenBalance(tokenContractId, holder) {
    const response = await fetch(`https://indexer.example.com/balances/${holder}/${tokenContractId}`);
    if (!response.ok) throw new Error(`indexer returned ${response.status}`);
    const body = (await response.json()) as { amount: string };
    return BigInt(body.amount);
  },
};

const service = createBalanceService(indexerReader, []);
```

## Bundle impact

| Import | Pulls in | Approx. minified size |
| --- | --- | --- |
| `vellar-sdk/balances` only | nothing external | about 1 KB |
| `vellar-sdk/rpc` | `@stellar/stellar-sdk` | hundreds of KB |

The `vellar-sdk/balances` figure is a tested guarantee: CI bundles a consumer of
that subpath alone and fails if any `@stellar/stellar-sdk` code appears or the
bundle exceeds its ceiling. See [Advanced Usage](/docs/advanced#subpath-exports).
