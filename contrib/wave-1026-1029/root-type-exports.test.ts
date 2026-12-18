// Root-export contract for the four domain types documented in
// `website/content/docs/advanced.md` (issue #1026):
//
//   Domain types (Network, WalletSession, CreateWalletInput,
//   SignTransactionInput) are exported from the package root.
//
// These are pure types, so the contract is a compile-time import from the
// public `vellar-sdk` entry (aliased to `src/index.ts` by vitest.alias.ts).
// If any of the four stops being re-exported from the root, the `import type`
// below fails `tsc --noEmit` once this file is under `src/` (see README
// "Integration into Core"). All four are genuinely exported today — no root
// export bug was found.

import { describe, expect, it } from "vitest";
import type {
  CreateWalletInput,
  Network,
  SignTransactionInput,
  WalletSession,
} from "vellar-sdk";

// Compile-time presence: each alias must resolve to a real exported type.
type _Network = Network;
type _WalletSession = WalletSession;
type _CreateWalletInput = CreateWalletInput;
type _SignTransactionInput = SignTransactionInput;

// Shape guards — these fail to compile if a type is exported but has drifted
// from the documented domain contract.
type AssertNetwork = _Network extends "testnet" | "mainnet" ? true : never;
type AssertSession = _WalletSession extends { accountId: string; network: Network } ? true : never;
type AssertCreate = _CreateWalletInput extends { network: Network } ? true : never;
type AssertSign = _SignTransactionInput extends { xdr: string; network: Network } ? true : never;

const _compileChecks: [AssertNetwork, AssertSession, AssertCreate, AssertSign] = [true, true, true, true];

describe("domain types importable from the vellar-sdk root (#1026)", () => {
  it("loads the package root entry that re-exports the domain types", async () => {
    const root = await import("vellar-sdk");
    expect(root).toBeTypeOf("object");
    // createVellarWallet is the documented root entry point; its presence
    // confirms the root module is the same surface the types hang off.
    expect(typeof (root as { createVellarWallet?: unknown }).createVellarWallet).toBe("function");
  });

  it("keeps the compile-time root-import checks referenced", () => {
    expect(_compileChecks).toEqual([true, true, true, true]);
  });
});
