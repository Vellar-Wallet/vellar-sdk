# Silent Reconnect: Wiring session.keyId Persistence

> Complete worked example: persist `session.keyId` after `create()`, read it back
> on a later page load, and pass it into the kit to reconnect without a WebAuthn prompt.

Silent reconnect is **conditional on host wiring**. The SDK does not persist
`keyId` for you — your application must save it after `create()` or `connect()`,
then feed it back into the kit on the next page load.

## How it works

1. `create()` or `connect()` returns a `WalletSession` with a `keyId` field.
2. You persist `session.keyId` (e.g. `localStorage`).
3. On the next page load, you read the `keyId` and pass it when constructing
   the kit or calling `kit.connectWallet({ keyId })`.
4. `connect()` resumes silently — no WebAuthn discovery prompt.

```
  create() ──► session.keyId ──► persist ──► page reload ──► read keyId
                                                                    │
  connect() ◄── kit.connectWallet({ keyId }) ◄─────────────────────┘
     │
     └──► WalletSession (silent, no prompt)
```

## Strategy A: localStorage persistence

```ts
const LOCAL_STORAGE_KEY = "vellar.session.keyId";

// After create() or connect():
function persistKeyId(session: WalletSession) {
  if (session.keyId) {
    localStorage.setItem(LOCAL_STORAGE_KEY, session.keyId);
  }
}

// On a later page load:
function readKeyId(): string | undefined {
  return localStorage.getItem(LOCAL_STORAGE_KEY) ?? undefined;
}

// Silent reconnect:
async function reconnectSilently(kit: PasskeyKitLike, network: "testnet" | "mainnet") {
  const keyId = readKeyId();
  if (!keyId) return null;

  // Resume the kit connection (skips WebAuthn discovery).
  if (!kit.wallet) {
    await kit.connectWallet({ keyId });
  }

  // Resolve the contractId through your backend.
  const found = await backend.lookupContractId({ keyId, network });
  return found;
}
```

## Strategy B: createSessionStore-based persistence

The SDK's `createSessionStore` with a `SessionStorageAdapter` handles the same
flow using the lower-level building blocks:

```ts
import { createSessionStore, type SessionStorageAdapter } from "vellar-sdk";

// Your storage adapter (localStorage, IndexedDB, etc.)
const storage: SessionStorageAdapter = {
  async load() {
    const raw = localStorage.getItem("vellar.session");
    return raw ? JSON.parse(raw) : null;
  },
  async save(session: WalletSession) {
    localStorage.setItem("vellar.session", JSON.stringify(session));
  },
  async clear() {
    localStorage.removeItem("vellar.session");
  },
};

const store = createSessionStore({ storage });

// On page load: restore the persisted session.
await store.restore();
const session = store.getState().session;
if (session?.keyId) {
  // Resume the kit silently.
  if (!kit.wallet) {
    await kit.connectWallet({ keyId: session.keyId });
  }
}
```

## Full create → persist → reload → reconnect

See [`silent-reconnect-example.ts`](./silent-reconnect-example.ts) for a
runnable implementation of the complete flow.

## Cross-reference

This worked example is introduced where `keyId` is first mentioned in
`wallet-methods.md` under `connect()`. The conditional nature of silent
reconnect (dependent on host wiring) is documented there and in the
`WalletSession.keyId` type comment.

## Notes

- `keyId` is public data (the passkey's base64url credential id) — safe to store
  in `localStorage`.
- Without host wiring (no persisted `keyId` passed to the kit), `connect()` runs
  the full WebAuthn discovery ceremony and prompts the user.
- `serverSessionId` is optional and unrelated to silent reconnect.
