// Example: rotate an agent's session key mid-session, during a simulated
// long-running x402 payment loop, without interrupting settlement.
//
// `createSessionKeySigner` (src/x402-signer.ts) produces a standalone
// `SmartAccountX402Signer` per key — rotation is just swapping which signer
// instance the payment loop currently holds a reference to. This example
// wraps that swap in a small `RotatingSigner` so a loop's reference never has
// to change, only the signer it currently delegates to.
//
// Run with: npx tsx agent-key-rotation-mid-loop.ts

import type { SmartAccountX402Signer } from "../../src/x402-types";

/** Delegates to whichever signer is "active"; `rotate` swaps it. The address
 * stays fixed (same smart account) across a rotation — only the signing key
 * (and which policies it is governed by) changes. */
export class RotatingSigner implements SmartAccountX402Signer {
  private active: SmartAccountX402Signer;

  constructor(initial: SmartAccountX402Signer) {
    this.active = initial;
  }

  get address(): string {
    return this.active.address;
  }

  rotate(next: SmartAccountX402Signer): void {
    if (next.address !== this.active.address) {
      throw new Error(
        `rotate() must keep the same smart-account address; got ${next.address}, had ${this.active.address}`,
      );
    }
    this.active = next;
  }

  signAuthEntry(
    entryXdr: string,
    opts: { networkPassphrase: string; expirationLedger: number },
  ): Promise<string> {
    return this.active.signAuthEntry(entryXdr, opts);
  }
}

/** Simulates one x402 payment: sign a fake auth-entry XDR with whatever signer
 * is currently active. Standing in for a real `wallet.x402.fetch` round trip
 * so this example stays dependency-free and runnable offline. */
async function settleOnePayment(signer: SmartAccountX402Signer, index: number): Promise<string> {
  const fakeEntryXdr = `fake-entry-${index}`;
  return signer.signAuthEntry(fakeEntryXdr, {
    networkPassphrase: "Test SDF Network ; September 2015",
    expirationLedger: 1000 + index,
  });
}

async function main() {
  const address = "CWALLET0000000000000000000000000000000000000000000000";
  const makeFakeSigner = (label: string): SmartAccountX402Signer => ({
    address,
    async signAuthEntry() {
      return `signed-by-${label}`;
    },
  });

  const signer = new RotatingSigner(makeFakeSigner("key-A"));
  const results: string[] = [];

  for (let i = 0; i < 6; i++) {
    // Mint a replacement key and swap partway through the loop (after the 3rd
    // payment), then "revoke" key-A by simply dropping the reference — there is
    // nothing else holding it once rotate() runs.
    if (i === 3) {
      signer.rotate(makeFakeSigner("key-B"));
      console.log("-- rotated to key-B after payment", i - 1, "--");
    }
    results.push(await settleOnePayment(signer, i));
  }

  console.log("Settlements:", results);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
