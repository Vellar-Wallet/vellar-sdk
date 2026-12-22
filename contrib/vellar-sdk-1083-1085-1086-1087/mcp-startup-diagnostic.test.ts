import { readFileSync } from "node:fs";
import path from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VellarWalletConfig } from "../../src/client";
import { X402NotConfiguredError, type SmartAccountX402Signer } from "../../src/x402-types";
import { clearRegisteredSecrets } from "../../packages/mcp-x402-payer/src/output";
import { repoRoot } from "./error-docs-check";
import { STARTUP_FAILURE_PREFIX, namedField, runPayerStartup, startupDiagnostic } from "./mcp-startup-diagnostic";

const RPC = "https://soroban-testnet.stellar.org";
const signer: SmartAccountX402Signer = {
  address: "CWALLET",
  async signAuthEntry() {
    throw new Error("never signs at startup");
  },
};

function wallet(x402: Record<string, unknown> | undefined, extra: Record<string, unknown> = {}): VellarWalletConfig {
  return {
    network: "testnet",
    appName: "mcp payer",
    kit: {} as never,
    backend: {} as never,
    sac: {} as never,
    isValidAddress: () => true,
    ...(x402 && { x402: x402 as never }),
    ...extra,
  } as VellarWalletConfig;
}

let secret: string;
let stdout: string;
let stderr: string;

beforeEach(() => {
  secret = Keypair.random().secret();
  stdout = "";
  stderr = "";
  vi.spyOn(process.stdout, "write").mockImplementation((c: unknown) => ((stdout += String(c)), true));
  vi.spyOn(process.stderr, "write").mockImplementation((c: unknown) => ((stderr += String(c)), true));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  clearRegisteredSecrets();
});

function expectClean(out: string): void {
  expect(out).not.toContain(secret);
  expect(out).not.toMatch(/\n\s+at /);
  expect(out).not.toMatch(/\bS[A-Z2-7]{55}\b/);
}

describe("MCP payer startup diagnostic for X402NotConfiguredError (#1083)", () => {
  it("happy path: a valid x402 config starts, prints nothing, exits 0", () => {
    const out = runPayerStartup({ secret, wallet: wallet({ signer, simulationSourceAccount: "GSOURCE", rpcUrl: RPC }) });
    expect(out).toMatchObject({ exitCode: 0, stderr: "" });
    expect(stdout).toBe("");
  });

  it("a missing rpcUrl is one clear stderr line naming `rpcUrl`, exit 1", () => {
    const out = runPayerStartup({ secret, wallet: wallet({ signer, simulationSourceAccount: "GSOURCE" }) });
    expect(out.exitCode).toBe(1);
    expect(out.error).toBeInstanceOf(X402NotConfiguredError);
    expect(out.stderr.startsWith(`${STARTUP_FAILURE_PREFIX}X402NotConfiguredError: `)).toBe(true);
    expect(out.stderr).toContain("got undefined");
    expect(namedField(out.stderr)).toBe("rpcUrl");
    expect(out.stderr.trimEnd().split("\n")).toHaveLength(1);
    expect(stdout).toBe("");
  });

  it("a malformed rpcUrl names `rpcUrl` and the expected shape", () => {
    const out = runPayerStartup({ secret, wallet: wallet({ signer, simulationSourceAccount: "GSOURCE", rpcUrl: "not a url" }) });
    expect(namedField(out.stderr)).toBe("rpcUrl");
    expect(out.stderr).toContain("soroban-testnet.stellar.org");
  });

  it("a missing signer names `signer`", () => {
    const out = runPayerStartup({ secret, wallet: wallet({ simulationSourceAccount: "GSOURCE", rpcUrl: RPC }) });
    expect(out.error).toBeInstanceOf(X402NotConfiguredError);
    expect(namedField(out.stderr)).toBe("signer");
  });

  it("a missing simulationSourceAccount names `x402.simulationSourceAccount`", () => {
    const out = runPayerStartup({ secret, wallet: wallet({ signer, rpcUrl: RPC }) });
    expect(namedField(out.stderr)).toBe("x402.simulationSourceAccount");
  });

  it("a secret key stranded in the same config object is never printed", () => {
    const out = runPayerStartup({
      secret,
      wallet: wallet({ signer, simulationSourceAccount: "GSOURCE", secretKey: secret }, { secret }),
    });
    expect(out.exitCode).toBe(1);
    expectClean(out.stderr);
    expectClean(stdout);
  });

  it("a secret pasted into rpcUrl is echoed by the SDK but redacted in the diagnostic", () => {
    const out = runPayerStartup({ secret, wallet: wallet({ signer, simulationSourceAccount: "GSOURCE", rpcUrl: secret }) });
    // The SDK message quotes the bad value. Redaction is the only thing between it and stderr.
    expect((out.error as Error).message).toContain(secret);
    expectClean(out.stderr);
    expect(out.stderr).toContain("[REDACTED]");
    expect(namedField(out.stderr)).toBe("rpcUrl");
  });

  it("redacts a secret-shaped value even when it was never registered", () => {
    const out = runPayerStartup({ wallet: wallet({ signer, simulationSourceAccount: "GSOURCE", rpcUrl: secret }) });
    expectClean(out.stderr);
  });

  it("redacts a registered non-Stellar secret, such as an API key in an RPC URL", () => {
    const apiKey = "rpc-api-key-SENTINEL-do-not-print";
    const out = runPayerStartup({
      secret: apiKey,
      wallet: wallet({ signer, simulationSourceAccount: "GSOURCE", rpcUrl: `soroban rpc ${apiKey}` }),
    });
    expect(out.stderr).not.toContain(apiKey);
    expect(out.stderr).toContain("[REDACTED]");
  });

  it("never prints a stack trace", () => {
    const err = new X402NotConfiguredError("wallet.x402 requires a valid `rpcUrl` (got undefined).");
    expect(err.stack).toMatch(/\n\s+at /);
    expect(startupDiagnostic(err)).not.toMatch(/\n\s+at /);
  });
});

describe("the harness matches packages/mcp-x402-payer/src/bin.ts", () => {
  const bin = readFileSync(path.join(repoRoot, "packages/mcp-x402-payer/src/bin.ts"), "utf8");

  it("bin.ts writes the same one-line startup failure, through formatError, and exits 1", () => {
    expect(bin).toContain("process.stderr.write(`" + STARTUP_FAILURE_PREFIX + "${formatError(err)}\\n`);");
    expect(bin).toMatch(/process\.exit\(1\)/);
  });

  it("bin.ts registers the secret before building anything that can fail", () => {
    const register = bin.indexOf("registerSecret(config.secret)");
    expect(register).toBeGreaterThan(0);
    for (const later of ["createSpendLedger(", "createSmartAccountSigner(", "createPayer("]) {
      expect(bin.indexOf(later, bin.indexOf("async function main"))).toBeGreaterThan(register);
    }
  });
});
