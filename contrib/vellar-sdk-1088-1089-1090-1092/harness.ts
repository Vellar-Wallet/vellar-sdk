// Runs one X402ErrorFixture through the real SDK entry points: the
// `createVellarWallet` factory, then `wallet.x402.fetch` or `wallet.pay`.
//
// Only the edges are faked: the resource server (fetchImpl), the Soroban RPC
// (AssembledTransaction.build and getLatestLedger), the passkey kit/backend/SAC
// the wallet is constructed with, and a signer that echoes the entry it is
// given. Guards, requirement selection, auth-entry checks, the facade's config
// checks and the facilitator-reason mapping are all the SDK's own code.

import { vi } from "vitest";
import { Address, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { createVellarWallet, type VellarWalletConfig } from "../../src/client";
import { PAYTO, SIM_SOURCE, TOKEN, response402 } from "../../src/x402-test-fixtures";
import type { SmartAccountX402Signer, X402Response } from "../../src/x402-types";
import type { FetchLike } from "../../src/x402-client";
import {
  EXPIRATION_LEDGER_OFFSET,
  LATEST_LEDGER,
  RESOURCE_URL,
  SIGNER_ADDRESS,
  facilitatorResponse,
  type X402ErrorFixture,
} from "./fixtures/x402-error-fixtures";

export interface FixtureRun {
  error?: unknown;
  results: X402Response[];
  /** Every request that reached the resource server, in order. */
  requests: { url: string; paymentSignature?: string }[];
  /** The expirationLedger the SDK asked the signer to bind each signature to. */
  signedExpirationLedgers: number[];
}

/** A V1 auth entry for transfer(SIGNER, PAYTO, amount): what simulation returns unsigned. */
export function unsignedTransferAuthEntry(amount: bigint, asset = TOKEN): xdr.SorobanAuthorizationEntry {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(SIGNER_ADDRESS).toScAddress(),
        nonce: xdr.Int64.fromString("1"),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(asset).toScAddress(),
          functionName: "transfer",
          args: [
            nativeToScVal(SIGNER_ADDRESS, { type: "address" }),
            nativeToScVal(PAYTO, { type: "address" }),
            nativeToScVal(amount, { type: "i128" }),
          ],
        }),
      ),
      subInvocations: [],
    }),
  });
}

function fakeKit() {
  return {
    createWallet: vi.fn(async () => ({ keyIdBase64: "key", contractId: SIGNER_ADDRESS, signedTx: "x" })),
    connectWallet: vi.fn(async () => ({ keyIdBase64: "key", contractId: SIGNER_ADDRESS })),
    sign: vi.fn(async (tx: unknown) => tx),
    wallet: undefined,
  };
}

function fakeBackend() {
  return {
    submitWalletCreation: vi.fn(async () => ({ sessionId: "s" })),
    lookupContractId: vi.fn(async () => ({ contractId: SIGNER_ADDRESS, sessionId: "s" })),
    submitTransaction: vi.fn(async () => ({ hash: "h" })),
  };
}

function fakeSac() {
  return { getSACClient: vi.fn(() => ({ transfer: vi.fn(async () => "xdr") })) };
}

function integerAmount(raw: string | undefined): bigint {
  return raw !== undefined && /^\d+$/.test(raw) ? BigInt(raw) : 0n;
}

/** The wallet config a fixture describes, wired to the given fakes. */
export function walletConfigFor(
  fixture: X402ErrorFixture,
  fetchImpl: FetchLike,
  signer: SmartAccountX402Signer,
): VellarWalletConfig {
  const { x402, rpcUrl } = fixture.wallet;
  return {
    network: "testnet",
    appName: "contract-test",
    kit: fakeKit() as never,
    backend: fakeBackend() as never,
    sac: fakeSac() as never,
    isValidAddress: () => true,
    ...(rpcUrl !== undefined && { rpcUrl }),
    ...(x402 !== "absent" && {
      x402: {
        signer,
        simulationSourceAccount: SIM_SOURCE,
        fetchImpl,
        expirationLedgerOffset: EXPIRATION_LEDGER_OFFSET,
        ...(x402.rpcUrl !== undefined && { rpcUrl: x402.rpcUrl }),
      },
    }),
  };
}

export async function runFixture(fixture: X402ErrorFixture): Promise<FixtureRun> {
  const run: FixtureRun = { results: [], requests: [], signedExpirationLedgers: [] };
  const amount = integerAmount(fixture.challenge?.[0]?.amount);
  const asset = fixture.challenge?.[0]?.asset ?? TOKEN;

  const build = vi.spyOn(AssembledTransaction, "build").mockImplementation(
    async () =>
      ({
        built: {
          operations: [{ auth: [unsignedTransferAuthEntry(amount, asset)] }],
          toXDR: () => "mock-built-transaction-xdr",
        },
      }) as never,
  );
  const ledger = vi
    .spyOn(rpc.Server.prototype, "getLatestLedger")
    .mockResolvedValue({ sequence: LATEST_LEDGER } as never);

  // Each payment is an unpaid probe followed by at most one paid retry.
  const fetchImpl: FetchLike = async (url, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const paymentSignature = headers["PAYMENT-SIGNATURE"];
    run.requests.push({ url: String(url), ...(paymentSignature && { paymentSignature }) });
    if (!paymentSignature) return response402(fixture.challenge ?? []);
    if (!fixture.facilitator) throw new Error(`fixture ${fixture.id}: SDK retried with no facilitator response defined`);
    return facilitatorResponse(fixture.facilitator);
  };

  const signer: SmartAccountX402Signer = {
    address: SIGNER_ADDRESS,
    async signAuthEntry(entryXdr, opts) {
      run.signedExpirationLedgers.push(opts.expirationLedger);
      return entryXdr;
    },
  };

  try {
    const wallet = createVellarWallet(walletConfigFor(fixture, fetchImpl, signer));
    if (fixture.path === "pay") {
      await wallet.pay({ to: PAYTO, amount: 1n, token: { contractId: TOKEN, symbol: "USDC", decimals: 7 } });
    } else if (fixture.path === "x402.fetch") {
      for (let i = 0; i < (fixture.repeat ?? 1); i++) {
        run.results.push(await wallet.x402.fetch(RESOURCE_URL, fixture.fetchOptions ?? { maxAmount: 0n }));
      }
    }
  } catch (err) {
    run.error = err;
  } finally {
    build.mockRestore();
    ledger.mockRestore();
  }
  return run;
}

/** Assert a run matched its fixture's expectation. Returns failure messages (empty = pass). */
export function checkRun(fixture: X402ErrorFixture, run: FixtureRun): string[] {
  const out: string[] = [];
  const exp = fixture.expect;
  const signed = run.signedExpirationLedgers.length > 0;

  if ("paid" in exp) {
    if (run.error) out.push(`expected success, got ${String(run.error)}`);
    if (run.results.length !== (fixture.repeat ?? 1) || run.results.some((r) => !r.paid)) {
      out.push(`expected ${fixture.repeat ?? 1} paid result(s)`);
    }
  } else {
    const err = run.error;
    if (!(err instanceof exp.error)) {
      out.push(`expected ${exp.error.name}, got ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`);
    } else {
      if (err.name !== exp.error.name) out.push(`error.name is ${err.name}, not ${exp.error.name}`);
      if (exp.message && !exp.message.test(err.message)) out.push(`message ${JSON.stringify(err.message)} !~ ${exp.message}`);
      if (exp.reason) {
        const reason = (err as { reason?: unknown }).reason;
        if (typeof reason !== "string" || !exp.reason.test(reason)) {
          out.push(`reason ${JSON.stringify(reason)} !~ ${exp.reason}`);
        }
      }
    }
    if (exp.notError && err instanceof exp.notError) {
      out.push(`must never surface as ${exp.notError.name}`);
    }
  }
  if (signed !== exp.signed) out.push(`expected signed=${exp.signed}, signer was ${signed ? "" : "not "}called`);
  if (run.requests.length !== exp.requests) {
    out.push(`expected ${exp.requests} request(s) to the resource server, saw ${run.requests.length}`);
  }
  return out;
}
