/**
 * Issue #1056: Runnable zero-downtime agent key rotation example for a
 * long-running x402 payment loop.
 *
 * Implements the safe overlap sequence:
 *   1. Mint replacement key via `wallet.agents.mint` while original is still active
 *   2. Construct replacement `createSessionKeySigner` with the same policy co-signers
 *   3. Verify replacement signer works BEFORE touching the original key
 *   4. Atomically swap the active signer inside `createRotatableSigner`
 *   5. Drain any in-flight signing calls still using the original key
 *   6. Revoke original key via `wallet.agents.revoke` ONLY after steps 1–5 succeed
 */

import { Keypair } from "@stellar/stellar-sdk";
import type {
  AgentPolicyGrant,
  AgentsFacade,
  MintAgentResult,
} from "../../src/agents-facade";
import type {
  SmartAccountX402Signer,
  X402Client,
  X402Response,
} from "../../src/x402-types";
import {
  resolveCreateSessionKeySigner,
  type CreateSessionKeySignerFn,
} from "./session-signer-compat";

/**
 * A `SmartAccountX402Signer` proxy whose underlying signer can be swapped
 * atomically while a long-running x402 payment loop is executing.
 */
export interface RotatableSigner extends SmartAccountX402Signer {
  /** Atomically switch future `signAuthEntry` calls to `next`. */
  swap(next: SmartAccountX402Signer): void;
  /** Inspect the currently active delegate signer. */
  current(): SmartAccountX402Signer;
  /** Number of `signAuthEntry` calls currently in flight. */
  inFlightCount(): number;
  /** Resolves once all currently in-flight `signAuthEntry` calls have finished. */
  waitForDrain(): Promise<void>;
}

/**
 * Wrap an initial `SmartAccountX402Signer` so a long-running wallet/client can
 * rotate its underlying ed25519 session key without restarting or interrupting
 * in-flight payments.
 */
export function createRotatableSigner(initial: SmartAccountX402Signer): RotatableSigner {
  let active = initial;
  let inFlight = 0;
  let drainResolvers: Array<() => void> = [];

  return {
    get address() {
      return active.address;
    },
    current() {
      return active;
    },
    inFlightCount() {
      return inFlight;
    },
    swap(next: SmartAccountX402Signer) {
      if (next.address !== active.address) {
        throw new Error(
          `Cannot swap rotatable signer: replacement address ${next.address} ` +
            `does not match wallet address ${active.address}.`,
        );
      }
      active = next;
    },
    waitForDrain() {
      if (inFlight === 0) return Promise.resolve();
      return new Promise<void>((resolve) => {
        drainResolvers.push(resolve);
      });
    },
    async signAuthEntry(entryXdr, opts) {
      // Snapshot the active signer at entry so a concurrent swap() never cuts
      // off an in-flight call midway.
      const delegate = active;
      inFlight += 1;
      try {
        return await delegate.signAuthEntry(entryXdr, opts);
      } finally {
        inFlight -= 1;
        if (inFlight === 0 && drainResolvers.length > 0) {
          const pending = drainResolvers;
          drainResolvers = [];
          for (const resolve of pending) resolve();
        }
      }
    },
  };
}

export interface RotateAgentKeyOptions {
  /** Passkey-signed admin facade (`wallet.agents`) used to mint & revoke. */
  agents: AgentsFacade;
  /** The rotatable signer currently wired into the running x402 payment loop. */
  rotatableSigner: RotatableSigner;
  /** Public key (`G...`) of the original key being replaced. */
  currentPublicKey: string;
  /** Token + policy grants to attach to the replacement key. */
  grants: AgentPolicyGrant[];
  /** Policy contract IDs passed to `createSessionKeySigner` (must match `grants`). */
  policies: readonly string[];
  /** Optional replacement keypair (defaults to `Keypair.random()`). */
  nextKeypair?: Keypair;
  /** Optional expiration for the replacement key (defaults to +7 days). */
  expiresAt?: Date | number;
  /** Optional durability store (defaults to `"persistent"`). */
  store?: "persistent" | "temporary";
  /**
   * Optional verification callback invoked AFTER minting and constructing the
   * replacement signer, and BEFORE swapping or revoking the original key.
   * Throwing here aborts rotation safely with the original key still active.
   */
  verifyReplacement?: (
    signer: SmartAccountX402Signer,
    minted: MintAgentResult,
  ) => Promise<void>;
  /** Optional signer factory override (defaults to `resolveCreateSessionKeySigner()`). */
  createSessionKeySigner?: CreateSessionKeySignerFn;
  /** Optional lifecycle observer for logging / audit assertions. */
  onStep?: (step: "minted" | "verified" | "swapped" | "drained" | "revoked") => void;
}

export interface RotateAgentKeyResult {
  previousPublicKey: string;
  replacementPublicKey: string;
  minted: MintAgentResult;
  revoked: { hash: string };
  replacementSigner: SmartAccountX402Signer;
}

/**
 * Rotate an agent key without downtime:
 *   1. Mint replacement key while original key stays active
 *   2. Construct replacement signer
 *   3. Confirm replacement signer works (`verifyReplacement`)
 *   4. Atomically swap the loop's signer
 *   5. Wait for any in-flight signing calls to drain
 *   6. Revoke the original key
 *
 * Guarantees the original key is NEVER revoked before the replacement key is
 * confirmed minted, verified, and installed in the running loop.
 */
export async function rotateAgentKey(
  opts: RotateAgentKeyOptions,
): Promise<RotateAgentKeyResult> {
  const nextKey = opts.nextKeypair ?? Keypair.random();
  const expiresAt = opts.expiresAt ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  // 1. Mint replacement while original is still active on-chain.
  const minted = await opts.agents.mint({
    publicKey: nextKey.publicKey(),
    grants: opts.grants,
    expiresAt,
    store: opts.store ?? "persistent",
  });
  opts.onStep?.("minted");

  // 2. Construct replacement signer from the newly minted key.
  const buildSigner = opts.createSessionKeySigner ?? (await resolveCreateSessionKeySigner());
  const replacementSigner = buildSigner({
    address: opts.rotatableSigner.address,
    secretKey: nextKey.secret(),
    policies: opts.policies,
  });

  // 3. Verify the replacement signer works BEFORE swapping or revoking old key.
  if (opts.verifyReplacement) {
    await opts.verifyReplacement(replacementSigner, minted);
    opts.onStep?.("verified");
  }

  // 4. Atomically swap the active signer in the running loop.
  opts.rotatableSigner.swap(replacementSigner);
  opts.onStep?.("swapped");

  // 5. Wait for any in-flight signing calls on the previous signer to finish.
  await opts.rotatableSigner.waitForDrain();
  opts.onStep?.("drained");

  // 6. Revoke the original key ONLY now that replacement is active & verified.
  const revoked = await opts.agents.revoke(opts.currentPublicKey);
  opts.onStep?.("revoked");

  return {
    previousPublicKey: opts.currentPublicKey,
    replacementPublicKey: nextKey.publicKey(),
    minted,
    revoked,
    replacementSigner,
  };
}

export interface ContinuousLoopOptions {
  x402: X402Client;
  urls: readonly string[];
  maxAmount: bigint;
  allowedAssets?: string[];
  /** Trigger `onRotate` immediately after completing this 1-based tick index. */
  rotateAfterTick?: number;
  onRotate?: () => Promise<RotateAgentKeyResult>;
}

export interface ContinuousLoopResult {
  responses: X402Response[];
  rotation?: RotateAgentKeyResult;
}

/**
 * Simulate a long-running x402 payment loop that performs a live key rotation
 * mid-run without dropping any payment.
 */
export async function runContinuousPaymentLoop(
  opts: ContinuousLoopOptions,
): Promise<ContinuousLoopResult> {
  const responses: X402Response[] = [];
  let rotation: RotateAgentKeyResult | undefined;

  for (let i = 0; i < opts.urls.length; i++) {
    const url = opts.urls[i]!;
    const res = await opts.x402.fetch(url, {
      maxAmount: opts.maxAmount,
      ...(opts.allowedAssets ? { allowedAssets: opts.allowedAssets } : {}),
    });
    responses.push(res);

    if (opts.rotateAfterTick === i + 1 && opts.onRotate) {
      rotation = await opts.onRotate();
    }
  }

  return { responses, ...(rotation ? { rotation } : {}) };
}
