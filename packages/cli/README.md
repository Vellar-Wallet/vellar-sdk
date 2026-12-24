# vellar-cli

Command-line tool for discovering, quoting, paying for, and inspecting
[x402](https://x402.org) resources on Stellar.

This CLI pays **only from a Vellar smart account**. To choose a path, see the
[x402 decision guide](https://github.com/Vellar-Wallet/vellar-sdk/blob/dev/website/content/docs/x402-choosing-a-path.md).

Every command supports `--json` for machine-readable output.

## Install

```sh
npm install -g vellar-cli
```

Requires a resolved [`vellar-sdk`](https://www.npmjs.com/package/vellar-sdk)
**≥ 0.4.0** — the documented minimum for x402 features. The CLI checks the
resolved version at startup and refuses to run x402 commands below that floor
with a clear error instead of an obscure missing-export failure.

## Commands

### `vellar search <query>`

Search the Vellar Bazaar for payable resources.

```sh
vellar search "motivational quote"
vellar search "lorem ipsum" --limit 5 --json
```

Prints the resource URL, its price per accepted scheme, and the trust block.
`settlements` and `uniquePayers` are counted from observed on-chain activity, so
they are the only fields in a listing a seller cannot write themselves.

### `vellar quote <url>`

Check the price of a resource without paying. One HTTP request: nothing is
signed and no key is read.

```sh
vellar quote https://vellar-seller-demo.onrender.com/quote
```

Every payment option in the challenge is printed, including whether fees are
sponsored. Without sponsorship the payer needs XLM of its own.

### `vellar pay <url>`

Pay for a resource and print the content.

```sh
vellar pay https://vellar-seller-demo.onrender.com/quote \
  --secret-file ~/.vellar/key \
  --max 1000000
```

`--max` is a hard ceiling in the asset's base units. Stellar Asset Contracts use
7 decimals, so `1000000` is 0.1 units. The payment is refused, unsigned, if the
price exceeds `--max`, if the seller offers no `exact` option on the chosen
network, or if the seller does not advertise sponsored fees.

The CLI pays only from a Vellar smart account. Only the `exact` scheme is
payable. An `upto`-only seller is reported rather than half-attempted.

> **Prefer `--secret-file`.** A secret passed as `--secret` lands in shell
> history and is visible in the process table. `VELLAR_SECRET` works too, and
> keeps it off the command line.

Roughly one testnet settlement in three fails with an empty `transaction` field,
which means nothing was spent and a fresh attempt is safe. A non-empty
`transaction` means fees were charged: do not retry.

### `vellar x402-config <config-path>`

Validate a candidate x402 JSON config before a payment attempt. Each check is
reported separately. The command calls the same SDK guards `createVellarWallet`
uses, so a missing `rpcUrl` fails with `X402NotConfiguredError`.

```sh
vellar x402-config ./x402.json
```

### `vellar ledger-window <agent-key>`

Estimate remaining budget in the current tumbling spend window for an agent
key. This is an estimate only: real enforcement is on-chain.

```sh
vellar ledger-window GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN --spent 1000
```

### `vellar inspect <tx-hash>`


Look up a Stellar transaction by hash.

```sh
vellar inspect be33bb71b0a2c74c465bf0243c45e081bc7c5b66a337e2d8a5c0bbb82f54ede6
```

Prints the hash, success flag, ledger, fee charged, source account, and fee
account. On a sponsored settlement the source and fee accounts differ and the
buyer appears in neither, which is fee sponsorship shown on-chain rather than
asserted.

### `vellar session`

Print the current persisted WalletSession fields for debugging.

```sh
vellar session
vellar session --json
```

Outputs all persisted session fields: `accountId`, `network`, `connected`,
`authMethod`, `createdAt`, `lastActiveAt`, and optional `serverSessionId` and
`keyId`.

**keyId masking:** In human-readable output, `keyId` (the passkey credential id)
is shown with the first 8 and last 4 characters visible and the middle masked
(e.g., `AQID...oKw`). This protects against casual shoulder-surfing while
keeping the credential id recognizable for debugging. The `--json` output
includes the full `keyId` unmasked, since JSON is typically captured in logs or
files, not read in-terminal.

**When no session is persisted**, the command prints a clear message and exits
cleanly (exit code 0).

### `vellar keys mint <public-key>`

Mint a policy-limited agent key (requires wallet session and passkey signature).

```sh
vellar keys mint GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE \
  --grant CTOKEN@CPOLICY1,CPOLICY2 \
  --grant CTOKEN2@CPOLICY3 \
  --expires 2026-12-20T00:00:00Z \
  --store persistent
```

The agent key is a real on-chain signer restricted to specific tokens and policy
contracts. All operations are co-signed by the attached policies inside the
wallet's `__check_auth`, so the key cannot exceed its budget or escape its
policies even if compromised.

**Options:**

- `<public-key>`: Agent's ed25519 public key (G...). Generate with
  `Keypair.random()` on the agent.
- `--grant <grant>`: Token grant in format `CTOKEN@CPOLICY1,CPOLICY2` (required,
  repeatable). Policies are AND-ed per token; at least one policy is required
  per grant.
- `--expires <iso-timestamp>`: Optional ISO 8601 timestamp for on-chain key
  expiration. Expired keys stop signing without revoke.
- `--store <mode>`: Signer durability, `persistent` (default) or `temporary`
  (may evict at storage TTL).
- `--json`: Output raw JSON response.
- `--verbose`: Show request/response details (secrets redacted).
- `--debug`: Enable debug logging (secrets redacted).

Returns the transaction hash, public key, and optional expiration timestamp.

### `vellar keys revoke <public-key>`

Revoke an agent key (passkey-signed, immediate effect).

```sh
vellar keys revoke GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE
```

On-chain removal is immediate: the key stops signing the moment the transaction
confirms. This is the remote kill for a lost or misbehaving agent.

**Options:**

- `<public-key>`: Agent ed25519 public key (G...) to revoke.
- `--json`: Output raw JSON response.
- `--verbose`: Show request/response details (secrets redacted).
- `--debug`: Enable debug logging (secrets redacted).

Returns the transaction hash.

## Environment variables

| Variable                 | Meaning                                               |
| ------------------------ | ----------------------------------------------------- |
| `VELLAR_FACILITATOR_URL` | Facilitator base URL (default: the hosted instance)   |
| `VELLAR_SECRET`          | Payer secret key, used by `pay` when no flag is given |
| `VELLAR_NETWORK`         | `testnet` (default) or `mainnet`                      |

## Notes

Vellar runs on `stellar:testnet` only. The hosted facilitator sleeps after 15
minutes idle, so the first call after a sleep takes roughly 45 seconds.

Debug a paid route with `GET`, never `HEAD`: a `HEAD` request carries no payment
challenge, so a correctly wired paid route looks free.

## License

Apache-2.0
