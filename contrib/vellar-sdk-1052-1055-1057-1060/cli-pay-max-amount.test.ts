// Unit tests for CLI `vellar pay --max-amount` flag (#1060).
//
// Verifies:
//   - `--max-amount` and `--decimals` flag registration and defaults.
//   - Decimals-aware conversion via the batch #981 `maxAmount` helper into
//     exact bigint base units before invoking the SDK payment executor.
//   - Refusal before signing when a quoted price exceeds `--max-amount`,
//     surfacing the exact `MaxAmountExceededError` semantics as the SDK (both
//     human-readable and `--json` modes).
//   - Happy path at and below the ceiling (including non-7 asset decimals).
//   - Key failure modes: negative/malformed `--max-amount`, invalid `--decimals`,
//     conflicting `--max-amount` + `--max`, and README documentation coverage.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MaxAmountExceededError } from "../../src/x402-guards";
import { TOKEN, requirements, response402 } from "../../src/x402-test-fixtures";
import {
  DEFAULT_ASSET_DECIMALS,
  DEFAULT_MAX_BASE_UNITS,
  enforceCliMaxAmount,
  makePayCommandWithMaxAmount,
  resolveCliMaxAmount,
  type CliPaymentExecutionInput,
} from "./cli-pay-max-amount";

// Throwaway keypair seed matching `packages/cli/src/commands/pay.test.ts` (never funded).
const FAKE_SECRET = "SDABELWZ4DABVQRAO2IH6GXLHIJADWG7ZEXRWBBV5JRJBZMSGYU5IQ33";

function optionFor(flags: string) {
  return makePayCommandWithMaxAmount().options.find((o) => o.long === flags);
}

function stubExit() {
  return vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    throw new Error(`exit:${code}`);
  }) as never);
}

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.VELLAR_SECRET;
});

describe("CLI pay --max-amount flag (#1060)", () => {
  it("registers --max-amount (no default) and --decimals (default 7)", () => {
    expect(optionFor("--max-amount")).toBeDefined();
    expect(optionFor("--max-amount")?.defaultValue).toBeUndefined();
    expect(optionFor("--decimals")?.defaultValue).toBe(String(DEFAULT_ASSET_DECIMALS));
    expect(optionFor("--max")?.defaultValue).toBe(String(DEFAULT_MAX_BASE_UNITS));
  });

  it("converts human-readable --max-amount via the decimals-aware helper into exact bigint base units", () => {
    // Worked example from website/content/docs/buyers/spend-controls.md: 0.1 at 7 decimals -> 1_000_000n.
    expect(resolveCliMaxAmount({ maxAmount: "0.1" })).toBe(1_000_000n);
    expect(resolveCliMaxAmount({ maxAmount: "1" })).toBe(10_000_000n);
    expect(resolveCliMaxAmount({ maxAmount: "0.0000001" })).toBe(1n);
    // Over-precise input floors toward zero so the ceiling never authorizes more than typed.
    expect(resolveCliMaxAmount({ maxAmount: "1.00000009" })).toBe(10_000_000n);
    // Non-7 decimals assets.
    expect(resolveCliMaxAmount({ maxAmount: "2.5", decimals: "2" })).toBe(250n);
    expect(resolveCliMaxAmount({ maxAmount: "42", decimals: "0" })).toBe(42n);
  });

  it("happy path: converts --max-amount to bigint base units and passes it to the SDK executor when price is within cap", async () => {
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => response402([requirements({ amount: "5000000" })]));
    const executePayment = vi.fn(
      async (_input: CliPaymentExecutionInput) =>
        new Response(JSON.stringify({ quote: "keep building" }), { status: 200 }),
    );

    await makePayCommandWithMaxAmount({ fetchImpl, executePayment }).parseAsync([
      "node",
      "pay",
      "https://example.test/quote",
      "--secret",
      FAKE_SECRET,
      "--max-amount",
      "0.5",
    ]);

    // Exactly at the boundary: 0.5 at 7 decimals == 5_000_000n == quoted price.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(executePayment).toHaveBeenCalledTimes(1);
    expect(executePayment.mock.calls[0]![0].maxAmount).toBe(5_000_000n);
    expect(executePayment.mock.calls[0]![0].chosen.amount).toBe("5000000");
    expect(out).toHaveBeenCalledWith(JSON.stringify({ quote: "keep building" }));
  });

  it("happy path: honours custom --decimals when converting --max-amount", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => response402([requirements({ amount: "250" })]));
    const executePayment = vi.fn(
      async (_input: CliPaymentExecutionInput) => new Response("unlocked", { status: 200 }),
    );

    await makePayCommandWithMaxAmount({ fetchImpl, executePayment }).parseAsync([
      "node",
      "pay",
      "https://example.test/quote",
      "--secret",
      FAKE_SECRET,
      "--max-amount",
      "2.5",
      "--decimals",
      "2",
    ]);

    expect(executePayment).toHaveBeenCalledTimes(1);
    expect(executePayment.mock.calls[0]![0].maxAmount).toBe(250n);
  });

  it("refuses to proceed when quoted price exceeds --max-amount and surfaces MaxAmountExceededError semantics", async () => {
    const errLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = stubExit();
    // Seller asks for 5_000_000 (0.50 units @ 7 decimals); user caps at 0.1 (1_000_000n).
    const fetchImpl = vi.fn(async () => response402([requirements({ amount: "5000000" })]));
    const executePayment = vi.fn();

    await expect(
      makePayCommandWithMaxAmount({ fetchImpl, executePayment }).parseAsync([
        "node",
        "pay",
        "https://example.test/expensive",
        "--secret",
        FAKE_SECRET,
        "--max-amount",
        "0.1",
      ]),
    ).rejects.toThrow("exit:1");

    expect(exit).toHaveBeenCalledWith(1);
    // Payment executor / signer was NEVER invoked — only the unpaid 402 probe ran.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(executePayment).not.toHaveBeenCalled();

    const stderr = errLog.mock.calls.flat().join(" ");
    expect(stderr).toContain("MaxAmountExceededError");
    expect(stderr).toContain("5000000");
    expect(stderr).toContain("1000000");
    expect(stderr).toContain(TOKEN);
    expect(stderr).toMatch(/refusing to sign/i);
  });

  it("emits structured MaxAmountExceededError JSON in --json mode when refusing an over-cap quote", async () => {
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    const exit = stubExit();
    const fetchImpl = vi.fn(async () => response402([requirements({ amount: "5000000" })]));
    const executePayment = vi.fn();

    await expect(
      makePayCommandWithMaxAmount({ fetchImpl, executePayment }).parseAsync([
        "node",
        "pay",
        "https://example.test/expensive",
        "--secret",
        FAKE_SECRET,
        "--max-amount",
        "0.1",
        "--json",
      ]),
    ).rejects.toThrow("exit:1");

    expect(exit).toHaveBeenCalledWith(1);
    expect(executePayment).not.toHaveBeenCalled();
    const payload = JSON.parse(String(out.mock.calls[0]?.[0])) as {
      error: string;
      required: string;
      maxAmount: string;
      asset: string;
    };
    expect(payload.error).toBe("MaxAmountExceededError");
    expect(payload.required).toBe("5000000");
    expect(payload.maxAmount).toBe("1000000");
    expect(payload.asset).toBe(TOKEN);
  });

  it("enforceCliMaxAmount throws the real SDK MaxAmountExceededError with matching required/maxAmount/asset fields", () => {
    let caught: unknown;
    try {
      enforceCliMaxAmount({ amount: "5000000", asset: TOKEN }, 1_000_000n);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(MaxAmountExceededError);
    const err = caught as MaxAmountExceededError;
    expect(err.name).toBe("MaxAmountExceededError");
    expect(err.required).toBe(5_000_000n);
    expect(err.maxAmount).toBe(1_000_000n);
    expect(err.asset).toBe(TOKEN);

    // Exact boundary passes and returns the parsed bigint.
    expect(enforceCliMaxAmount({ amount: "1000000", asset: TOKEN }, 1_000_000n)).toBe(1_000_000n);
  });

  it("rejects negative, malformed, or conflicting --max-amount / --decimals flags before any network call", async () => {
    const errLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = stubExit();
    const fetchImpl = vi.fn();
    const executePayment = vi.fn();

    const invalidCases: string[][] = [
      ["--max-amount", "-0.1"],
      ["--max-amount", "not-a-number"],
      ["--max-amount", "1.2.3"],
      ["--max-amount", "0.1", "--decimals", "-1"],
      ["--max-amount", "0.1", "--decimals", "1.5"],
      ["--max-amount", "0.1", "--max", "1000000"],
    ];

    for (const extraArgs of invalidCases) {
      errLog.mockClear();
      exit.mockClear();
      await expect(
        makePayCommandWithMaxAmount({ fetchImpl, executePayment }).parseAsync([
          "node",
          "pay",
          "https://example.test/quote",
          "--secret",
          FAKE_SECRET,
          ...extraArgs,
        ]),
        extraArgs.join(" "),
      ).rejects.toThrow("exit:1");

      expect(exit).toHaveBeenCalledWith(1);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(executePayment).not.toHaveBeenCalled();
    }
  });

  it("documents --max-amount and MaxAmountExceededError semantics in the proposed CLI README update", () => {
    const doc = readFileSync(
      fileURLToPath(new URL("./proposed-cli-readme-max-amount.md", import.meta.url)),
      "utf8",
    );
    expect(doc).toContain("--max-amount");
    expect(doc).toContain("--decimals");
    expect(doc).toContain("MaxAmountExceededError");
    expect(doc).toContain("spend-controls.md");
  });
});
