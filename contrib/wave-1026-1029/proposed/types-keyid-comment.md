Replacement for the `keyId` JSDoc on `WalletSession` in `src/types.ts`
(issue #1029 — documents the end-to-end persisted-keyId reconnect flow as a
tested property).

```ts
  /**
   * The passkey's base64url credential id: lets a fresh page resume the kit
   * connection without a WebAuthn prompt (connectWallet({ keyId }) skips the
   * discovery ceremony). Public data.
   *
   * Tested end-to-end (createSessionStore → restore → resumeKitConnection):
   * a session persisted with a keyId round-trips through the store and a
   * reconnect using that keyId skips discovery. Persist it alongside the
   * session for silent reconnect.
   */
  keyId?: string;
```
