// #1088: no two typed errors may share a code value.
//
// Two layers:
//   1. Runtime, over the x402 and agent-key error classes this batch documents:
//      construct each one and check the `name` it actually carries.
//   2. Static, over every error class in src/ and packages/*/src: resolve each
//      class's code (inherited when it never sets one) and fail on any collision
//      that is not in KNOWN_COLLISIONS, or on a listed one that has been fixed.

import { describe, expect, it } from "vitest";
import {
  KNOWN_COLLISIONS,
  collisionKey,
  extractErrorClasses,
  findCollisions,
  formatCollision,
  resolveCodes,
  scanSdkErrorClasses,
} from "./error-codes";
import {
  CatalogEntryUnverifiableError,
  DisallowedAssetError,
  FeeExceedsMaximumError,
  InvalidRequirementsError,
  MaxAmountExceededError,
  NoUsablePaymentOptionError,
  PaymentRejectedError,
  X402NotConfiguredError,
} from "../../src/x402-types";
import { FeeExceedsMaximumError as ClientFeeExceedsMaximumError } from "../../src/x402-client";
import {
  SettlementAlreadySettledError,
  SettlementAmountMismatchError,
  SettlementFailureError,
  SettlementInvalidSignatureError,
  SettlementSubmissionFailedError,
  SettlementTransactionFailedError,
  SettlementVerificationFailedError,
} from "../../src/x402-guards";
import { AuthEntryMismatchError } from "../../src/x402-auth-entry";
import {
  BudgetAttributeDeniedError,
  InvalidBudgetAttributeRuleError,
} from "../../src/x402-budget-attributes";
import {
  InvalidSigningConfigError,
  RequestSigningUnavailableError,
} from "../../src/x402-request-auth";
import {
  CapabilityDeniedError,
  InvalidCapabilityRuleError,
} from "../../src/x402-signer-capabilities";
import { AgentsNotConfiguredError, InvalidAgentInputError } from "../../src/agents-facade";

/** One instance per x402 / agent-key error class, built with real constructor args. */
const BATCH_ERRORS: ReadonlyArray<{ cls: string; make: () => Error }> = [
  { cls: "X402NotConfiguredError", make: () => new X402NotConfiguredError("m") },
  { cls: "MaxAmountExceededError", make: () => new MaxAmountExceededError(2n, 1n, "C") },
  { cls: "DisallowedAssetError", make: () => new DisallowedAssetError("C", ["D"]) },
  { cls: "NoUsablePaymentOptionError", make: () => new NoUsablePaymentOptionError("m") },
  { cls: "PaymentRejectedError", make: () => new PaymentRejectedError("m", "r") },
  { cls: "InvalidRequirementsError", make: () => new InvalidRequirementsError("m") },
  { cls: "FeeExceedsMaximumError", make: () => new FeeExceedsMaximumError("m", 1) },
  { cls: "CatalogEntryUnverifiableError", make: () => new CatalogEntryUnverifiableError("http://x", "http-scheme") },
  { cls: "SettlementFailureError", make: () => new SettlementFailureError("r", false) },
  { cls: "SettlementSubmissionFailedError", make: () => new SettlementSubmissionFailedError() },
  { cls: "SettlementVerificationFailedError", make: () => new SettlementVerificationFailedError() },
  { cls: "SettlementTransactionFailedError", make: () => new SettlementTransactionFailedError() },
  { cls: "SettlementInvalidSignatureError", make: () => new SettlementInvalidSignatureError() },
  { cls: "SettlementAmountMismatchError", make: () => new SettlementAmountMismatchError() },
  { cls: "SettlementAlreadySettledError", make: () => new SettlementAlreadySettledError() },
  { cls: "AuthEntryMismatchError", make: () => new AuthEntryMismatchError("f", "a", "b") },
  { cls: "BudgetAttributeDeniedError", make: () => new BudgetAttributeDeniedError({ merchant: "G", amount: 1n, at: new Date(0) }, [], "r") },
  { cls: "InvalidBudgetAttributeRuleError", make: () => new InvalidBudgetAttributeRuleError("m") },
  { cls: "RequestSigningUnavailableError", make: () => new RequestSigningUnavailableError("op") },
  { cls: "InvalidSigningConfigError", make: () => new InvalidSigningConfigError("m") },
  { cls: "CapabilityDeniedError", make: () => new CapabilityDeniedError({ contract: "C", functionName: "f" } as never, []) },
  { cls: "InvalidCapabilityRuleError", make: () => new InvalidCapabilityRuleError("m") },
  { cls: "AgentsNotConfiguredError", make: () => new AgentsNotConfiguredError() },
  { cls: "InvalidAgentInputError", make: () => new InvalidAgentInputError("m") },
];

describe("batch error codes (runtime)", () => {
  it.each(BATCH_ERRORS)("$cls carries its own class name as its code", ({ cls, make }) => {
    expect(make().name).toBe(cls);
  });

  it("every batch error's code is pairwise distinct", () => {
    const codes = BATCH_ERRORS.map(({ make }) => make().name);
    const dupes = codes.filter((c, i) => codes.indexOf(c) !== i);
    expect(dupes).toEqual([]);
  });

  it("subclasses of SettlementFailureError do not inherit the parent's code", () => {
    const parent = new SettlementFailureError("r", false).name;
    for (const { make } of BATCH_ERRORS.filter((e) => e.cls.startsWith("Settlement") && e.cls !== "SettlementFailureError")) {
      const err = make();
      expect(err).toBeInstanceOf(SettlementFailureError);
      expect(err.name).not.toBe(parent);
    }
  });

  it("documents the known FeeExceedsMaximumError split: same code, two classes, no shared instanceof", () => {
    // The thrown class (x402-client.ts) and the exported type (x402-types.ts)
    // are unrelated. A caller branching on `instanceof` gets the wrong answer;
    // only the shared `name` code still matches. See KNOWN_COLLISIONS.
    const thrown = new ClientFeeExceedsMaximumError(500_000, "fee_exceeds_maximum");
    expect(ClientFeeExceedsMaximumError).not.toBe(FeeExceedsMaximumError);
    expect(thrown).not.toBeInstanceOf(FeeExceedsMaximumError);
    expect(thrown.name).toBe(new FeeExceedsMaximumError("m").name);
  });
});

describe("every SDK error class (static scan)", () => {
  const resolved = resolveCodes(scanSdkErrorClasses());
  const collisions = findCollisions(resolved);
  const known = new Set(KNOWN_COLLISIONS.map((k) => k.key));

  it("finds the SDK's error classes, including every runtime-checked batch class", () => {
    const names = new Set(resolved.map((r) => r.className));
    for (const { cls } of BATCH_ERRORS) expect(names, cls).toContain(cls);
  });

  it("no collision outside KNOWN_COLLISIONS", () => {
    const unexpected = collisions.filter((c) => !known.has(collisionKey(c)));
    expect(unexpected.map(formatCollision).join("\n\n")).toBe("");
  });

  it("every KNOWN_COLLISIONS entry still collides (remove it once fixed) and says why", () => {
    const live = new Set(collisions.map(collisionKey));
    for (const k of KNOWN_COLLISIONS) {
      expect(live, k.key).toContain(k.key);
      expect(k.why.length).toBeGreaterThan(20);
    }
  });
});

describe("scanner (unit)", () => {
  it("reads the name literal from each class body", () => {
    const src = `
      export class AError extends Error { constructor(){ super("a"); this.name = "AError"; } }
      export class BError extends Error { constructor(){ super("b"); this.name = 'BError'; } }
      export class NotAnError extends Thing {}
    `;
    expect(extractErrorClasses("f.ts", src).map((e) => [e.className, e.ownName])).toEqual([
      ["AError", "AError"],
      ["BError", "BError"],
    ]);
  });

  it("a subclass that forgets this.name inherits its parent's code and collides with it", () => {
    const src = `
      export class ParentError extends Error { constructor(){ super("p"); this.name = "ParentError"; } }
      export class ChildError extends ParentError { constructor(){ super(); } }
    `;
    const collisions = findCollisions(resolveCodes(extractErrorClasses("f.ts", src)));
    expect(collisions).toHaveLength(1);
    expect(collisions[0]!.code).toBe("ParentError");
    expect(collisions[0]!.classes.map((c) => c.className).sort()).toEqual(["ChildError", "ParentError"]);
  });

  it("a copy-pasted name literal is a collision", () => {
    const src = `
      export class OneError extends Error { constructor(){ super("1"); this.name = "OneError"; } }
      export class TwoError extends Error { constructor(){ super("2"); this.name = "OneError"; } }
    `;
    const [c] = findCollisions(resolveCodes(extractErrorClasses("f.ts", src)));
    expect(c?.code).toBe("OneError");
    expect(formatCollision(c!)).toMatch(/TwoError in f\.ts/);
  });

  it("distinct codes produce no collisions", () => {
    const src = `
      export class OneError extends Error { constructor(){ super("1"); this.name = "OneError"; } }
      export class TwoError extends OneError { constructor(){ super(); this.name = "TwoError"; } }
    `;
    expect(findCollisions(resolveCodes(extractErrorClasses("f.ts", src)))).toEqual([]);
  });

  it("collisionKey is independent of declaration order", () => {
    const a = { className: "XError", file: "a.ts", parent: "Error", ownName: "XError", code: "XError" };
    const b = { ...a, file: "b.ts" };
    expect(collisionKey({ code: "XError", classes: [a, b] })).toBe(
      collisionKey({ code: "XError", classes: [b, a] }),
    );
  });
});
