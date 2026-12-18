# Wave 1026–1029: Root type exports, doc-to-type sync, and keyId reconnect

Reference implementations for the four assigned `vellar-sdk` issues. Everything
here lives under `contrib/` because external contributor PRs may only change
that directory (see `CONTRIBUTING.md` rule 3 and the `close-prs-outside-contrib`
workflow).

## Issues

| Issue | File | What it adds |
| --- | --- | --- |
| #1026 | [root-type-exports.test.ts](root-type-exports.test.ts) | Test that `Network`, `WalletSession`, `CreateWalletInput`, `SignTransactionInput` are importable from the `vellar-sdk` root |
| #1027 | [wallet-interface-doc-sync.mjs](wallet-interface-doc-sync.mjs) + [wallet-interface-doc-sync.test.ts](wallet-interface-doc-sync.test.ts) | Check that the shipped `VellarWallet` interface matches `wallet-methods.md` |
| #1028 | same checker + proposed CI job below | Ongoing CI enforcement naming the specific out-of-sync member |
| #1029 | [session-keyid-reconnect.test.ts](session-keyid-reconnect.test.ts) | `WalletSession.keyId` round-trips through `createSessionStore` and a silent reconnect |

## Verification

From the repo root (after a normal `npm install`):

```sh
npx vitest run contrib/wave-1026-1029
node contrib/wave-1026-1029/wallet-interface-doc-sync.mjs
```

The `*.test.ts` files are hermetic. The checker script is a standalone CLI
suitable for a CI job.

---

## #1026 — Root type exports

`root-type-exports.test.ts` imports all four documented domain types from the
public `vellar-sdk` specifier (aliased to `src/index.ts` by `vitest.alias.ts`)
and asserts their documented shapes at compile time.

**Finding:** all four types are genuinely re-exported from the root via
`src/index.ts` → `export * from "./types"`. No root-export bug to fix.

### Integration into Core

1. Move `root-type-exports.test.ts` to `src/index.exports.test.ts` (fold the
   cases into the existing export-surface suite) or keep it beside that file as
   `src/root-type-exports.test.ts`. The `import type { … } from "vellar-sdk"`
   path then goes through the real package name; switching to `"./index"` is
   equally fine inside `src/`.
2. Nothing else. The types already ship on the root.

---

## #1027 — `VellarWallet` vs `wallet-methods.md`

`wallet-interface-doc-sync.mjs` extracts the real `VellarWallet` member names
from the built `dist/index.d.ts` when present, otherwise from
`src/client.ts` (same declaration), and compares them against the interface
block in `website/content/docs/wallet-methods.md`. It fails with the specific
member name, never a generic diff:

```
VellarWallet interface is out of sync with wallet-methods.md
  real type source: src/client.ts
  - real member `agents` is not documented in wallet-methods.md
  - real member `x402` is not documented in wallet-methods.md
```

This check is the basis for the doc-generator effort tracked elsewhere: once
the interface and the doc stay mechanically aligned, generating the member list
from the type is a pure refactor.

**Finding (existing drift):** `VellarWallet` exposes `agents` and `x402`, but
`wallet-methods.md` only documents `session`, `create`, `connect`, `pay`,
`policies`, `connector`, `payments`. Proposed doc fix is in
[proposed/wallet-methods.md](proposed/wallet-methods.md).

### Integration into Core

1. Copy `wallet-interface-doc-sync.mjs` to `scripts/check-wallet-interface-doc-sync.mjs`.
2. Apply [proposed/wallet-methods.md](proposed/wallet-methods.md) (documents
   `agents` and `x402` so the live check passes).
3. Copy `wallet-interface-doc-sync.test.ts` to `src/wallet-interface-doc-sync.test.ts`
   and drop the live-drift assertion in favor of `expect(result.ok).toBe(true)`.

---

## #1028 — CI enforcement

The same checker is a one-shot CLI (`node contrib/wave-1026-1029/wallet-interface-doc-sync.mjs`,
exit 1 on drift). Unit tests cover the happy path and both failure modes,
including a deliberately undocumented `brandNewMember` fixture proving the
check catches a new member that docs missed.

### Integration into Core

1. **CI job** — add the workflow in [proposed/ci-wallet-interface-doc-sync.yml](proposed/ci-wallet-interface-doc-sync.yml)
   (or the equivalent job in `ci.yml`), running the script on pull requests
   that touch `src/client.ts` or `website/content/docs/wallet-methods.md`.
2. **CONTRIBUTING.md** — add the section in
   [proposed/CONTRIBUTING-snippet.md](proposed/CONTRIBUTING-snippet.md).
3. Keep the fixture test (`brandNewMember`) so the gate cannot silently rot.

---

## #1029 — Persisted `keyId` silent reconnect

`session-keyid-reconnect.test.ts` persists a `WalletSession` with a `keyId`
through `createSessionStore`, restores it on a fresh store (same adapter),
then reconnects a fresh kit via `resumeKitConnection` — the documented silent
path (`connectWallet({ keyId })` skips the discovery ceremony). It asserts:

- the persisted `keyId` round-trips through the store;
- the reconnect passes exactly `{ keyId }` and **no** `getContractId` hook
  (discovery would pass one);
- a normal `wallet.connect()` without a persisted `keyId` still does discovery;
- the restored wallet can `pay()` with the `keyId` still on the session.

### Integration into Core

1. Apply the `WalletSession.keyId` comment in
   [proposed/types-keyid-comment.md](proposed/types-keyid-comment.md) to
   `src/types.ts`, recording the end-to-end flow as a tested property.
2. Move `session-keyid-reconnect.test.ts` to
   `src/session-keyid-reconnect.test.ts` (or fold the cases into
   `src/session.test.ts` / `src/passkeykit-connector.test.ts`).

---

## Maintainer follow-up required

These changes were kept inside `contrib/` to survive the contributor PR guard.
To fully satisfy the literal issue text a maintainer needs to:

- Promote the tests and the checker into `src/` / `scripts/` as spelled out
  above (issues #1026–#1029 all ask for work on the real suite or CI).
- Land the `wallet-methods.md` and `types.ts` doc updates in `proposed/`.
- Wire the CI job and the CONTRIBUTING note.

Nothing outside `contrib/` is modified by this submission.
