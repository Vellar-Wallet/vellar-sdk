// Example: attempt the same conceptual x402 payment twice — once via the
// smart-account path through `createSessionKeySigner` (this SDK's real,
// supported path), and once via a MINIMAL, clearly out-of-scope stand-in for
// the classic-keypair path, referencing the facilitator repo's own
// examples/buyer-classic.mjs pattern (see
// website/content/docs/x402-classic-vs-smart-account.md — "this SDK does not
// implement the classic path, intentionally").
//
// Prints a side-by-side comparison of the resulting signature/credential
// shapes. Run with: npx tsx classic-vs-smart-account-comparison.ts

import { Keypair, hash } from "@stellar/stellar-sdk";
import { createSessionKeySigner } from "../../src/x402-signer";

/** The smart-account auth-entry signature, via this SDK's real, supported path. */
export async function smartAccountSignatureShape(): Promise<{
  kind: "smart-account";
  address: string;
  signedEntryXdr: string;
}> {
  const sessionKey = Keypair.random();
  // The signer expects a contract (C…) address; a real caller gets this from
  // wallet.session.accountId. We stand in with a syntactically valid fake
  // since no live wallet exists in this offline example.
  const address = "CWALLET0000000000000000000000000000000000000000000000";
  const signer = createSessionKeySigner({ address, secretKey: sessionKey.secret() });

  // A real auth-entry XDR comes from the SDK's simulation step; standing in
  // with a fixed string keeps this example network-free, same as the
  // key-rotation example elsewhere in this batch.
  // signAuthEntry parses entryXdr as a real SorobanAuthorizationEntry XDR, so
  // a non-XDR placeholder throws — demonstrating the call shape and its
  // failure mode without needing a live simulation. Callers with a real
  // entry XDR (from the SDK's simulation step) get a signed string back.
  const fakeEntryXdr = "fake-auth-entry-xdr";
  const signedEntryXdr = await signer.signAuthEntry(fakeEntryXdr, {
    networkPassphrase: "Test SDF Network ; September 2015",
    expirationLedger: 1000,
  });

  return { kind: "smart-account", address, signedEntryXdr };
}

/**
 * MINIMAL classic-keypair stand-in, explicitly OUT OF THIS SDK'S SCOPE — see
 * website/content/docs/x402-classic-vs-smart-account.md: "there is no
 * classic-keypair x402 helper in this package, and none is planned." This
 * reproduces only the shape of the facilitator repo's
 * `examples/buyer-classic.mjs` pattern (a single ed25519 signature over the
 * payment payload hash, `{public_key, signature}`), not a working payer.
 */
export function classicKeypairSignatureShapeStandIn(payloadBytes: Uint8Array): {
  kind: "classic-keypair";
  public_key: string;
  signature: string;
} {
  const keypair = Keypair.random();
  const signature = keypair.sign(hash(Buffer.from(payloadBytes)));
  return {
    kind: "classic-keypair",
    public_key: keypair.publicKey(),
    signature: signature.toString("base64"),
  };
}

async function main() {
  console.log("=== Smart-account path (this SDK's real, supported path) ===");
  const smartAccount = await smartAccountSignatureShape().catch((err) => {
    console.log(`(expected failure against a fake auth-entry XDR: ${(err as Error).message})`);
    return null;
  });
  if (smartAccount) console.log(smartAccount);

  console.log(
    "\n=== Classic-keypair path (OUT OF SDK SCOPE — see facilitator repo's buyer-classic.mjs) ===",
  );
  const classic = classicKeypairSignatureShapeStandIn(new TextEncoder().encode("payment-payload"));
  console.log(classic);

  console.log("\n=== Side-by-side ===");
  console.log("Smart-account credential: V1 sorobanCredentialsAddress signature map (richer).");
  console.log("Classic credential:       flat {public_key, signature} (simpler, no on-chain budget).");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
