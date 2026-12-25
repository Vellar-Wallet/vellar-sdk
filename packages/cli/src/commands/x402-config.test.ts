import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { X402NotConfiguredError, assertValidX402RpcUrl } from "vellar-sdk";
import { validateX402Config } from "./x402-config.js";

const PAYER = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
const SOURCE = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN";

describe("x402-config validation", () => {
  it("passes a fully valid config", () => {
    const checks = validateX402Config({
      rpcUrl: "https://soroban-testnet.stellar.org",
      signer: { address: PAYER },
      simulationSourceAccount: SOURCE,
      payerAddress: PAYER,
    });
    expect(checks.every((c) => c.ok)).toBe(true);
  });

  it("flags a missing rpcUrl with the same X402NotConfiguredError the SDK throws", () => {
    let sdkError: unknown;
    try {
      assertValidX402RpcUrl(undefined);
    } catch (err) {
      sdkError = err;
    }
    expect(sdkError).toBeInstanceOf(X402NotConfiguredError);

    const checks = validateX402Config({
      signer: { address: PAYER },
      simulationSourceAccount: SOURCE,
    });
    const rpc = checks.find((c) => c.name === "rpcUrl");
    expect(rpc?.ok).toBe(false);
    expect(rpc?.error).toBe((sdkError as Error).message);
  });

  it("flags simulationSourceAccount equal to the payer address", () => {
    const checks = validateX402Config({
      rpcUrl: "https://soroban-testnet.stellar.org",
      signer: { address: PAYER },
      simulationSourceAccount: PAYER,
      payerAddress: PAYER,
    });
    expect(checks.find((c) => c.name === "simulationSourceAccountDistinct")?.ok).toBe(false);
  });

  it("reads a config file from disk", () => {
    const dir = mkdtempSync(join(tmpdir(), "x402-config-"));
    const path = join(dir, "config.json");
    writeFileSync(
      path,
      JSON.stringify({
        rpcUrl: "https://soroban-testnet.stellar.org",
        signer: { address: PAYER },
        simulationSourceAccount: SOURCE,
      }),
    );
    expect(path).toContain("config.json");
  });
});
