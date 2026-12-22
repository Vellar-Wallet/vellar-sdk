// #1087: the most important batch errors, pinned BY NAME. Deliberately separate
// from the registry-driven scans in batch-errors.test.ts and
// error-docs-check.test.ts: a scan passes when a class silently drops out of
// its scope, this file does not. The expected codes are literals on purpose.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MaxAmountExceededError, X402NotConfiguredError } from "../../src/x402-types";
import { AuthEntryExpiredError, UnsupportedCredentialTypeError, codeOf } from "./batch-errors";
import { errorCodesPagePath } from "./error-docs-check";

const PINNED: ReadonlyArray<{ name: string; code: string; make: () => Error }> = [
  {
    name: "X402NotConfiguredError",
    code: "X402_NOT_CONFIGURED",
    make: () => new X402NotConfiguredError("wallet.x402 requires `x402` config in createVellarWallet."),
  },
  {
    name: "MaxAmountExceededError",
    code: "PAYMENT_MAX_AMOUNT_EXCEEDED",
    make: () => new MaxAmountExceededError(5n, 1n, "CASSET"),
  },
  {
    name: "AuthEntryExpiredError",
    code: "X402_AUTH_ENTRY_EXPIRED",
    make: () => new AuthEntryExpiredError(10, 11),
  },
  {
    name: "UnsupportedCredentialTypeError",
    code: "X402_UNSUPPORTED_CREDENTIAL_TYPE",
    make: () => new UnsupportedCredentialTypeError("sorobanCredentialsSourceAccount"),
  },
];

/** `error.code` documented for `name` in the stable-codes table, if any. */
function documentedCode(page: string, name: string): string | undefined {
  const row = page.split(/\r?\n/).find((l) => l.trim().startsWith(`| \`${name}\` | \``));
  return row?.split("|")[2]?.trim().replace(/`/g, "");
}

const page = readFileSync(errorCodesPagePath(), "utf8");

describe.each(PINNED)("$name", ({ name, code, make }) => {
  it("exposes a non-empty code equal to its pinned value", () => {
    const err = make();
    expect(err.name).toBe(name);
    const found = codeOf(err);
    expect(found?.code).toBeTruthy();
    expect(found?.code).toBe(code);
  });

  it("a code field on the instance, when present, is the pinned value", () => {
    const own = (make() as { code?: unknown }).code;
    if (own !== undefined) expect(own).toBe(code);
  });

  it("the code is stable: it does not depend on the message or the instance", () => {
    expect(codeOf(make())?.code).toBe(codeOf(make())?.code);
    const other = make();
    other.message = "something else entirely";
    expect(codeOf(other)?.code).toBe(code);
  });

  it("error-codes.md documents exactly this code", () => {
    expect(documentedCode(page, name)).toBe(code);
  });
});

describe("placement in error-codes.md", () => {
  it("the pinned codes come before every other error table on the page", () => {
    const firstOtherTable = page.indexOf("## SDK errors");
    expect(firstOtherTable).toBeGreaterThan(0);
    for (const { name } of PINNED) {
      const at = page.indexOf(`| \`${name}\` | \``);
      expect(at).toBeGreaterThan(0);
      expect(at).toBeLessThan(firstOtherTable);
    }
  });
});

describe("failure modes", () => {
  it("a wrong documented code is caught", () => {
    const wrong = "| `AuthEntryExpiredError` | `X402_EXPIRED` | when | retry |";
    expect(documentedCode(wrong, "AuthEntryExpiredError")).not.toBe("X402_AUTH_ENTRY_EXPIRED");
  });

  it("a missing row reads as undocumented", () => {
    expect(documentedCode("| `OtherError` | `OTHER` | x | y |", "AuthEntryExpiredError")).toBeUndefined();
  });

  it("a renamed class no longer resolves a code", () => {
    const err = Object.assign(new Error("x"), { name: "X402MisconfiguredError" });
    expect(codeOf(err)).toBeUndefined();
  });
});
