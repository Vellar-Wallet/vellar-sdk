import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_EXPIRATION_LEDGER_OFFSET } from "vellar-sdk";
import { loadConfig } from "../src/config.js";
import { testEnv } from "./helpers.js";

describe("expirationLedgerOffset", () => {
  it("uses the SDK exported default rather than a local hardcoded number", () => {
    const config = loadConfig(testEnv());
    expect(config.expirationLedgerOffset).toBe(DEFAULT_EXPIRATION_LEDGER_OFFSET);
    const scheme = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "..", "src", "smart-account-scheme.ts"),
      "utf8",
    );
    expect(scheme).toMatch(/DEFAULT_EXPIRATION_LEDGER_OFFSET/);
    expect(scheme).not.toMatch(/MAX_EXPIRATION_SECONDS = 300/);
  });

  it("allows an operator override", () => {
    const config = loadConfig({
      ...testEnv(),
      VELLAR_X402_EXPIRATION_LEDGER_OFFSET: "40",
    });
    expect(config.expirationLedgerOffset).toBe(40);
  });
});
