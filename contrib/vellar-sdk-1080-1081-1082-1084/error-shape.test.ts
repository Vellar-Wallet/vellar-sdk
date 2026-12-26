// #1084: every new typed error in this batch extends one shared base.

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "../structured-error-codes";
import { scanErrorClasses, sourceFiles } from "./error-shape-scan";
import {
  InvalidSimulationSourceError,
  SimulationSourceCheckFailedError,
  UnfundedSimulationSourceError,
} from "./funded-account";
import { SdkRangeInconsistentError } from "./payer-sdk-version";
import {
  ERROR_CODE_PATTERN,
  InvalidErrorCodeError,
  isVellarErrorShape,
  VellarError,
} from "./vellar-error";

const ROOT = join(__dirname, "../..");
const HERE = __dirname;
const srcPatch = readFileSync(join(HERE, "proposed/src-vellar-error.patch"), "utf8");
const payerPatch = readFileSync(join(HERE, "proposed/mcp-x402-payer-simulation-source.patch"), "utf8");

/**
 * The batch's errors that already exist on `dev`, and the code each gets.
 * Codes reuse the typed error catalog (contrib/structured-error-codes.ts) where
 * it already names the class.
 */
export const BATCH_ERROR_CODES = {
  // src/x402-types.ts, migrated by proposed/src-vellar-error.patch
  X402NotConfiguredError: "X402_NOT_CONFIGURED",
  MaxAmountExceededError: "PAYMENT_MAX_AMOUNT_EXCEEDED",
  DisallowedAssetError: "PAYMENT_DISALLOWED_ASSET",
  NoUsablePaymentOptionError: "PAYMENT_NO_USABLE_OPTION",
  PaymentRejectedError: "PAYMENT_REJECTED",
  InvalidRequirementsError: "PAYMENT_INVALID_REQUIREMENTS",
  // packages/mcp-x402-payer/src/errors.ts, same patch
  ConfigError: "CONFIG_PAYER_INVALID",
  SessionCeilingExceededError: "PAYER_SESSION_CEILING_EXCEEDED",
  SettlementFailedError: "PAYER_SETTLEMENT_FAILED",
  SelectionMismatchError: "PAYER_SELECTION_MISMATCH",
  IndeterminateSettlementError: "PAYER_SETTLEMENT_INDETERMINATE",
  // packages/mcp-x402-payer/src/version-guard.ts: shape only, see DUCK_TYPED
  X402SdkVersionError: "X402_SDK_VERSION_TOO_OLD",
} as const;

/** The new errors this batch adds (this folder, and the payer once the patch lands). */
export const NEW_ERROR_CODES = {
  InvalidSimulationSourceError: "X402_SIMULATION_SOURCE_INVALID",
  UnfundedSimulationSourceError: "X402_SIMULATION_SOURCE_UNFUNDED",
  SimulationSourceCheckFailedError: "X402_SIMULATION_SOURCE_CHECK_FAILED",
  SdkRangeInconsistentError: "CONFIG_PAYER_SDK_RANGE_INCONSISTENT",
} as const;

/**
 * Must work before vellar-sdk resolves, so it cannot import VellarError. It
 * carries the shape (`code` + `name`) by hand instead.
 */
const DUCK_TYPED = new Set(["X402SdkVersionError"]);

/**
 * Errors that predate this batch. Out of scope for #1084 and left alone. The
 * list is closed: a NEW error class that does not extend VellarError fails the
 * ratchet below instead of being added here.
 */
const LEGACY_ERRORS = new Set([
  "AgentsNotConfiguredError",
  "AuthEntryMismatchError",
  "BatchBalanceSizeError",
  "BudgetAttributeDeniedError",
  "CapabilityDeniedError",
  "CatalogEntryUnverifiableError",
  "CircuitOpenError",
  "FeeExceedsMaximumError",
  "FeeSponsorshipConfigError",
  "InvalidAgentInputError",
  "InvalidAmountError",
  "InvalidBudgetAttributeRuleError",
  "InvalidCapabilityRuleError",
  "InvalidRecipientError",
  "InvalidSigningConfigError",
  "MainnetConfigError",
  "NoPayableResultError",
  "OperatorConfigError",
  "PasskeyBrowserRequiredError",
  "PolicyApiError",
  "PolicyListFilterError",
  "PolicyNotDeployableError",
  "RateLimitError",
  "RequestSigningUnavailableError",
  "SettlementAlreadySettledError",
  "SettlementAmountMismatchError",
  "SettlementFailureError",
  "SettlementInvalidSignatureError",
  "SettlementSubmissionFailedError",
  "SettlementTransactionFailedError",
  "SettlementVerificationFailedError",
  "SmartAccountAuthError",
  "TransactionTimeoutError",
  "UnworkableTimeoutError",
  "WalletApiError",
  "WalletNetworkMismatchError",
  "WalletNotReadyError",
]);

class TestPaymentError extends VellarError {
  constructor(readonly amount: bigint) {
    super("PAYMENT_TEST_FAILURE", `test failure for ${amount}`);
  }
}
class TestSubPaymentError extends TestPaymentError {}

describe("VellarError", () => {
  it("happy path: carries code, message and the concrete class name", () => {
    const err = new TestPaymentError(5n);
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(VellarError);
    expect(err).toMatchObject({ code: "PAYMENT_TEST_FAILURE", name: "TestPaymentError", amount: 5n });
    expect(err.message).toBe("test failure for 5");
    expect(String(err)).toBe("TestPaymentError: test failure for 5");
    expect(err.stack).toContain("TestPaymentError");
  });

  it("a subclass of a subclass reports its own name and keeps the inherited code", () => {
    const err = new TestSubPaymentError(1n);
    expect(err.name).toBe("TestSubPaymentError");
    expect(err).toBeInstanceOf(TestPaymentError);
    expect(err.code).toBe("PAYMENT_TEST_FAILURE");
  });

  it.each(["", "payment_failed", "PAYMENTFAILED", "Payment_Failed", "_PAYMENT", "PAYMENT_", "PAYMENT-FAILED"])(
    "refuses the malformed code %j",
    (code) => {
      class Bad extends VellarError {
        constructor() {
          super(code, "x");
        }
      }
      expect(() => new Bad()).toThrow(InvalidErrorCodeError);
    },
  );

  it("the code is part of the shape JSON consumers see", () => {
    expect(JSON.parse(JSON.stringify(new TestPaymentError(1n), (_k, v) => (typeof v === "bigint" ? `${v}` : v))))
      .toMatchObject({ code: "PAYMENT_TEST_FAILURE", name: "TestPaymentError" });
  });

  it("isVellarErrorShape accepts the base and duck-typed errors, rejects the rest", () => {
    expect(isVellarErrorShape(new TestPaymentError(1n))).toBe(true);
    class Duck extends Error {
      readonly code = "X402_SDK_VERSION_TOO_OLD";
      constructor() {
        super("x");
        this.name = "Duck";
      }
    }
    expect(isVellarErrorShape(new Duck())).toBe(true);
    expect(isVellarErrorShape(new Error("plain"))).toBe(false);
    expect(isVellarErrorShape(Object.assign(new Error("x"), { code: "lower_case" }))).toBe(false);
    expect(isVellarErrorShape({ name: "X", code: "PAYMENT_X", message: "not an Error" })).toBe(false);
  });
});

describe("the new errors in this folder conform", () => {
  const instances = [
    new InvalidSimulationSourceError("bad", "G…"),
    new UnfundedSimulationSourceError("GABC", "testnet"),
    new SimulationSourceCheckFailedError("GABC", "ECONNREFUSED"),
    new SdkRangeInconsistentError("x", "^0.6.1", "0.6.3"),
  ];

  it.each(instances.map((e) => [e.name, e] as const))("%s extends VellarError with its registered code", (name, err) => {
    expect(err).toBeInstanceOf(VellarError);
    expect(isVellarErrorShape(err)).toBe(true);
    expect(err.code).toBe(NEW_ERROR_CODES[name as keyof typeof NEW_ERROR_CODES]);
  });

  it("every exported error class in this folder extends VellarError (static scan)", () => {
    const { errors } = scanErrorClasses(sourceFiles(HERE));
    const offenders = errors
      .filter((e) => !e.extendsVellarError && e.name !== "VellarError")
      .map((e) => e.name);
    expect(offenders).toEqual([]);
    expect(errors.map((e) => e.name)).toEqual(expect.arrayContaining(Object.keys(NEW_ERROR_CODES)));
  });
});

describe("exported Error subclasses in src/ and packages/mcp-x402-payer/src/", () => {
  const scan = scanErrorClasses([
    ...sourceFiles(join(ROOT, "src")),
    ...sourceFiles(join(ROOT, "packages/mcp-x402-payer/src")),
  ]);

  it("every exported error class resolves to Error", () => {
    expect(scan.unresolved).toEqual([]);
    expect(scan.errors.length).toBeGreaterThan(40);
  });

  it("every exported error class names itself, the half of the shape all of them already share", () => {
    expect(scan.errors.filter((e) => !e.setsOwnName).map((e) => e.name)).toEqual([]);
  });

  it("ratchet: a class that does not extend VellarError is legacy or a batch error the patch migrates", () => {
    const outside = scan.errors
      .filter((e) => !e.extendsVellarError)
      .map((e) => e.name)
      .filter((n) => !LEGACY_ERRORS.has(n) && !(n in BATCH_ERROR_CODES));
    // A new error landed without the shared base. Extend VellarError (CONTRIBUTING.md, "Adding a typed error").
    expect(outside).toEqual([]);
  });

  it("the legacy list has no stale entries", () => {
    const names = new Set(scan.errors.map((e) => e.name));
    expect([...LEGACY_ERRORS].filter((n) => !names.has(n))).toEqual([]);
  });

  it("every batch error exists, and the patch moves it onto the shared base with its code", () => {
    const byName = new Map(scan.errors.map((e) => [e.name, e]));
    for (const [name, code] of Object.entries(BATCH_ERROR_CODES)) {
      const found = byName.get(name);
      expect(found, name).toBeDefined();
      if (found!.extendsVellarError) continue; // patch already applied
      if (DUCK_TYPED.has(name)) {
        expect(srcPatch).toContain(`+  readonly code = "${code}";`);
      } else {
        expect(srcPatch).toContain(`+export class ${name} extends VellarError {`);
        expect(srcPatch).toContain(`"${code}"`);
        expect(srcPatch).toContain(`-    this.name = "${name}";`);
      }
    }
  });

  it("the payer patch's new errors extend the base too", () => {
    for (const name of ["InvalidSimulationSourceError", "UnfundedSimulationSourceError", "SimulationSourceCheckFailedError"]) {
      expect(payerPatch).toContain(`+export class ${name} extends VellarError {`);
    }
    expect(payerPatch).toContain('+import { VellarError } from "vellar-sdk";');
  });
});

describe("codes", () => {
  const all = { ...BATCH_ERROR_CODES, ...NEW_ERROR_CODES };

  it("are well-formed and unique", () => {
    for (const code of Object.values(all)) expect(code).toMatch(ERROR_CODE_PATTERN);
    expect(new Set(Object.values(all)).size).toBe(Object.values(all).length);
  });

  it("agree with the typed error catalog wherever it already names the class", () => {
    for (const [name, code] of Object.entries(all)) {
      const catalogued = (ERROR_CODES as Record<string, string>)[name];
      if (catalogued !== undefined) expect(code, name).toBe(catalogued);
    }
  });

  it("do not collide with a code the catalog gives a different class", () => {
    const catalog = new Map(Object.entries(ERROR_CODES).map(([n, c]) => [c, n]));
    for (const [name, code] of Object.entries(all)) {
      const owner = catalog.get(code);
      if (owner !== undefined) expect(owner).toBe(name);
    }
  });
});

describe("scanErrorClasses failure modes", () => {
  function scanSource(source: string) {
    const dir = mkdtempSync(join(tmpdir(), "error-scan-"));
    writeFileSync(join(dir, "a.ts"), source);
    return scanErrorClasses(sourceFiles(dir));
  }

  it("finds a direct Error subclass that does not use the base", () => {
    const { errors } = scanSource('export class FooError extends Error {\n  constructor() {\n    super("x");\n    this.name = "FooError";\n  }\n}\n');
    expect(errors).toMatchObject([{ name: "FooError", extendsVellarError: false, setsOwnName: true }]);
  });

  it("follows a chain through an intermediate class", () => {
    const { errors } = scanSource(
      'export class BaseError extends VellarError {\n}\nexport class LeafError extends BaseError {\n}\n',
    );
    expect(errors.find((e) => e.name === "LeafError")).toMatchObject({
      extendsVellarError: true,
      chain: ["LeafError", "BaseError", "VellarError", "Error"],
    });
  });

  it("flags a class that forgets its name", () => {
    const { errors } = scanSource('export class NamelessError extends Error {\n  constructor() {\n    super("x");\n  }\n}\n');
    expect(errors[0]!.setsOwnName).toBe(false);
  });

  it("flags a class that copies the wrong name", () => {
    const { errors } = scanSource('export class AError extends Error {\n  constructor() {\n    super("x");\n    this.name = "BError";\n  }\n}\n');
    expect(errors[0]!.setsOwnName).toBe(false);
  });

  it("reports an error class whose base it cannot resolve", () => {
    expect(scanSource("export class XError extends SomewhereElseError {\n}\n").unresolved).toMatchObject([
      { name: "XError", base: "SomewhereElseError" },
    ]);
  });

  it("ignores non-error classes and test files", () => {
    expect(scanSource("export class Widget extends Base {\n}\n")).toEqual({ errors: [], unresolved: [] });
  });
});
