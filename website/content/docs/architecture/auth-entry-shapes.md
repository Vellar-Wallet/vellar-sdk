# Auth-Entry Signature Shapes

Debugging a signature-related x402 failure starts with one question: **which
signature shape should this payment carry?** Two shapes exist, they are not
interchangeable, and a facilitator built for one rejects the other. This page
lists both structurally: the smart-account **V1-credentials** shape this SDK
produces (the signing code is `src/x402-signer.ts`), and the simpler
**classic-keypair** shape used by the facilitator repo's
[`examples/buyer-classic.mjs`](https://github.com/Vellar-Wallet/vellar-facilitator/blob/main/examples/buyer-classic.mjs).

## What both shapes share

On Stellar an x402 payment is a SEP-41 `transfer` authorized by a **Soroban
authorization entry** (`xdr.SorobanAuthorizationEntry`), and both paths build it
the same way at the top level:

1. Simulation returns the entry — the thing being signed arrives from the RPC.
2. The signer sets `signatureExpirationLedger` and hashes the entry preimage
   (`buildAuthorizationEntryPreimage` + `hash`).
3. The signature covers that payload hash and is written into the entry's
   `signature` ScVal.

The credential fields are identical on both paths:

| Field | Value |
| ----- | ----- |
| `credentials` | `sorobanCredentialsAddress` — the "V1" address credentials |
| `credentials.address` | the payer: a `C…` smart account or a `G…` account |
| `credentials.nonce` | per-entry nonce, from simulation |
| `credentials.signatureExpirationLedger` | ledger bound on the signature |
| `rootInvocation` | the SEP-41 `transfer` being authorized |

> **What "V1 credentials" means here.** In this SDK's shorthand, V1 is exactly
> the `sorobanCredentialsAddress` variant with the per-entry preimage recipe
> above. passkey-kit 0.14 upgrades entries to the newer CAP-0071-02 ("V2")
> format before hashing — hosted x402 facilitators reject that — which is why
> `src/x402-signer.ts` builds the V1 shape itself. The remaining credential
> variant, `sorobanCredentialsSourceAccount`, is rejected outright by the exact
> scheme (`invalid_exact_stellar_payload_unsupported_credential_type`).

Everything else differs in one place: the `signature` ScVal — who is claimed to
have signed, and in what structure.

## Smart-account shape: `Vec[Map[SignerKey → Signature]]`

`wallet.x402` signs as a smart account, so `__check_auth` on the wallet contract
verifies a **signature map** — one entry per allowed signer key, with optional
policy co-signers alongside (map keys in ScVal order, `"Ed25519"` before
`"Policy"`):

```text
Vec [
  Map {
    // SignerKey::Ed25519 (agent session key)
    Vec [ Symbol("Ed25519"), Bytes(pk32) ]
      → Vec [ Symbol("Ed25519"), Bytes(sig64) ],

    // SignerKey::Secp256r1 (human passkey)
    Vec [ Symbol("Secp256r1"), Bytes(keyId) ]
      → Vec [ Symbol("Secp256r1"), Map {
            Symbol("authenticator_data")  → Bytes(...),
            Symbol("client_data_json")    → Bytes(...),
            Symbol("signature")           → Bytes(...),
          } ],

    // SignerKey::Policy — a policy contract acting as co-signer
    Vec [ Symbol("Policy"), Address(...) ]
      → ...,
  }
]
```

A payment signed by a session key alone carries just the `Ed25519` entry; a
policy-governed key must also carry its `Policy` entries, or the wallet rejects
the entry before the policy is even consulted. Both signers this SDK ships
(`createSessionKeySigner`, `createPasskeyX402Signer`) produce this shape — a
smart-wallet signature map, never a bare keypair signature.

## Classic-keypair shape: one Stellar account signature

The classic path (`buyer-classic.mjs`) registers `@x402/stellar`'s
`ExactStellarScheme` with `createEd25519Signer(payerSecret)`: the payer's plain
ed25519 keypair signs the same payload hash, and the signature ScVal is the
ordinary **Stellar account signature** structure — a single flat key/value pair
with no signer-key variants and no policy co-signers:

```text
Vec [
  Map {
    Symbol("public_key") → Bytes(pk32),   // the payer's G-account key
    Symbol("signature")  → Bytes(sig64),  // its signature over the payload hash
  }
]
```

The host verifies that against the `G…` account's key directly. There is no
`__check_auth` and therefore **no policy runs** — nothing on-chain bounds the
spend. That is the whole difference: same protocol, same entry, one key and a
flat signature instead of the wallet's signature map.

## Side by side

| | Smart account (this SDK) | Classic keypair (`buyer-classic.mjs`) |
| - | ------------------------ | ------------------------------------- |
| Credential address | `C…` smart account | `G…` account |
| Credentials | V1 `sorobanCredentialsAddress` | V1 `sorobanCredentialsAddress` |
| Signs the payload hash with | session key (ed25519) or passkey (secp256r1) | the account's single ed25519 keypair |
| `signature` ScVal | `Vec[Map[SignerKey → Signature]]` | `Vec[Map { public_key, signature }]` |
| Policy co-signers | `SignerKey::Policy` entries in the map | none |
| Budget enforcement | on-chain, inside `__check_auth` | none |

## See also

- [x402 Agentic Payments](../x402.md) — the SDK flow that produces the
  smart-account shape.
- [Settlement Path](./settlement-path.md) — what the facilitator does with the
  signed entry.
- [Threat Model](./threat-model.md) — why forging either shape is out of scope
  for the facilitator.
