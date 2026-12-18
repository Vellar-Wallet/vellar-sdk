## Keeping the `VellarWallet` interface and its docs in sync

The public `VellarWallet` interface (`src/client.ts`) is documented in
`website/content/docs/wallet-methods.md`. The two are checked by
`scripts/check-wallet-interface-doc-sync.mjs`, which runs in CI as a dedicated
`wallet-interface-doc-sync` job on pull requests that touch either file.

**A change to the `VellarWallet` interface requires a corresponding
`wallet-methods.md` update in the same pull request.** The check fails with the
specific member name when a member is documented but missing from the type, or
present on the type but undocumented. Run it locally with:

```sh
node scripts/check-wallet-interface-doc-sync.mjs
```
