import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { assertUnattendedSigner } from "../src/signer.js";
import { stubSigner } from "./helpers.js";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, acc);
    else if (path.endsWith(".ts")) acc.push(path);
  }
  return acc;
}

describe("MCP payer signer architecture", () => {
  it("never references createPasskeyX402Signer in package source", () => {
    for (const file of walk(SRC)) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/createPasskeyX402Signer/);
    }
  });

  it("constructs the smart-account signer with createSessionKeySigner", () => {
    const source = readFileSync(join(SRC, "signer.ts"), "utf8");
    expect(source).toMatch(/createSessionKeySigner/);
    expect(source).not.toMatch(/createPasskeyX402Signer/);
  });

  it("refuses to start when the constructed signer is passkey-based", () => {
    const signer = { ...stubSigner(), kind: "passkey" as const };
    expect(() => assertUnattendedSigner(signer)).toThrow(/passkey-based/);
  });

  it("allows a session-key or keypair signer to start", () => {
    expect(() => assertUnattendedSigner({ ...stubSigner(), kind: "session-key" })).not.toThrow();
  });
});
