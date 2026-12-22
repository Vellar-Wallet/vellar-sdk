import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeLedgerWindow,
  formatDuration,
  makeLedgerWindowCommand,
  parseDurationMs,
  setLedgerWindowClock,
} from "./ledger-window.js";
import { estimateTumblingWindow, TumblingWindowInputError } from "./tumbling-window.js";

const DAY = 86_400_000;
const START = Date.parse("2026-12-22T00:00:00.000Z");

async function run(args: string[]): Promise<{ stdout: string; stderr: string; exitCode?: number }> {
  let stdout = "";
  let stderr = "";
  let exitCode: number | undefined;
  vi.spyOn(console, "log").mockImplementation((m: unknown) => void (stdout += `${String(m)}\n`));
  vi.spyOn(console, "error").mockImplementation((m: unknown) => void (stderr += `${String(m)}\n`));
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    exitCode = code;
  }) as never);
  await makeLedgerWindowCommand().parseAsync(args, { from: "user" });
  return { stdout, stderr, ...(exitCode !== undefined ? { exitCode } : {}) };
}

afterEach(() => {
  setLedgerWindowClock(undefined);
  vi.restoreAllMocks();
});

describe("time remaining until the next tumbling reset", () => {
  it("is window end minus now for a known window length and current time", () => {
    const r = computeLedgerWindow({
      cap: "1000000000",
      window: "24h",
      windowStart: new Date(START).toISOString(),
      spent: "250000000",
      now: new Date(START + 6 * 3_600_000).toISOString(),
    });
    expect(r.msUntilReset).toBe(18 * 3_600_000);
    expect(r.windowEndsAtMs).toBe(START + DAY);
    expect(r.remaining).toBe(750_000_000n);
    expect(r.rolledOver).toBe(false);
  });

  it("is near zero immediately before a reset", () => {
    const r = estimateTumblingWindow({
      cap: 100n,
      windowMs: DAY,
      windowStartMs: START,
      spent: 100n,
      nowMs: START + DAY - 1,
    });
    expect(r.msUntilReset).toBe(1);
    expect(r.remaining).toBe(0n);
    expect(r.rolledOver).toBe(false);
  });

  it("is the full window immediately after a reset, with the old spend dropped", () => {
    const r = estimateTumblingWindow({
      cap: 100n,
      windowMs: DAY,
      windowStartMs: START,
      spent: 100n,
      nowMs: START + DAY,
    });
    expect(r.msUntilReset).toBe(DAY);
    expect(r.remaining).toBe(100n);
    expect(r.spent).toBe(0n);
    expect(r.rolledOver).toBe(true);
    expect(r.windowEndsAtMs).toBeUndefined();
  });

  it("is the full window at the instant a window opens", () => {
    const r = estimateTumblingWindow({ cap: 100n, windowMs: DAY, windowStartMs: START, spent: 1n, nowMs: START });
    expect(r.msUntilReset).toBe(DAY);
    expect(r.remaining).toBe(99n);
  });

  it("reports a full window and the whole cap when nothing has been spent yet", () => {
    const r = estimateTumblingWindow({ cap: 100n, windowMs: DAY, spent: 0n, nowMs: START });
    expect(r).toMatchObject({ msUntilReset: DAY, remaining: 100n, rolledOver: false });
  });

  it("floors remaining at zero when spent exceeds the cap (the 2x boundary case)", () => {
    const r = estimateTumblingWindow({ cap: 100n, windowMs: DAY, windowStartMs: START, spent: 150n, nowMs: START + 1 });
    expect(r.remaining).toBe(0n);
  });
});

describe("input failure modes", () => {
  const base = { cap: 100n, windowMs: DAY, windowStartMs: START, spent: 0n, nowMs: START };

  it.each([
    ["zero cap", { cap: 0n }],
    ["zero window", { windowMs: 0 }],
    ["fractional window", { windowMs: 1.5 }],
    ["negative spent", { spent: -1n }],
    ["window start in the future", { windowStartMs: START + 1 }],
  ])("rejects %s", (_label, over) => {
    expect(() => estimateTumblingWindow({ ...base, ...over })).toThrow(TumblingWindowInputError);
  });

  it("rejects spend with no window start", () => {
    expect(() => estimateTumblingWindow({ cap: 100n, windowMs: DAY, spent: 5n, nowMs: START })).toThrow(
      /no window start/,
    );
  });

  it.each(["", "-1", "1.5h", "24x", "0", "0s"])("rejects window length %j", (raw) => {
    expect(() => parseDurationMs(raw)).toThrow(TumblingWindowInputError);
  });

  it("parses every supported unit", () => {
    expect(parseDurationMs("250")).toBe(250);
    expect(parseDurationMs("250ms")).toBe(250);
    expect(parseDurationMs("90s")).toBe(90_000);
    expect(parseDurationMs("15m")).toBe(900_000);
    expect(parseDurationMs("24h")).toBe(DAY);
    expect(parseDurationMs("1d")).toBe(DAY);
  });
});

describe("formatDuration", () => {
  it.each([
    [0, "0s"],
    [1, "1ms"],
    [999, "999ms"],
    [1_000, "1s"],
    [DAY + 2 * 3_600_000 + 3 * 60_000 + 4_000, "1d 2h 3m 4s"],
    [18 * 3_600_000, "18h"],
  ])("%d ms -> %s", (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected);
  });
});

describe("vellar ledger-window", () => {
  it("is named 'ledger-window' and requires --cap and --window", () => {
    const cmd = makeLedgerWindowCommand();
    expect(cmd.name()).toBe("ledger-window");
    const required = cmd.options.filter((o) => o.mandatory).map((o) => o.long);
    expect(required).toEqual(["--cap", "--window"]);
  });

  it("prints remaining budget and time until reset alongside each other", async () => {
    setLedgerWindowClock(() => START + 6 * 3_600_000);
    const { stdout, exitCode } = await run([
      "--cap",
      "1000000000",
      "--window",
      "24h",
      "--window-start",
      String(START),
      "--spent",
      "250000000",
    ]);
    expect(exitCode).toBeUndefined();
    expect(stdout).toMatch(/remaining:\s+750000000/);
    expect(stdout).toMatch(/time until reset:\s+18h/);
    expect(stdout).toContain("2026-12-23T00:00:00.000Z");
    expect(stdout).toMatch(/estimate/);
  });

  it("emits msUntilReset in --json output", async () => {
    const { stdout } = await run([
      "--cap",
      "100",
      "--window",
      "1d",
      "--window-start",
      String(START),
      "--spent",
      "40",
      "--now",
      String(START + DAY - 1),
      "--json",
    ]);
    const parsed = JSON.parse(stdout) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      remaining: "60",
      msUntilReset: 1,
      windowEndsAt: "2026-12-23T00:00:00.000Z",
      rolledOver: false,
      estimate: true,
    });
  });

  it("reports a rolled-over window as a full window with a note", async () => {
    const { stdout } = await run([
      "--cap",
      "100",
      "--window",
      "1d",
      "--window-start",
      String(START),
      "--spent",
      "100",
      "--now",
      String(START + DAY),
    ]);
    expect(stdout).toMatch(/remaining:\s+100/);
    expect(stdout).toMatch(/time until reset:\s+1d/);
    expect(stdout).toMatch(/has elapsed/);
  });

  it("exits 1 with a message on malformed input", async () => {
    const { stderr, exitCode } = await run(["--cap", "1.5", "--window", "24h"]);
    expect(exitCode).toBe(1);
    expect(stderr).toMatch(/invalid cap/);
  });
});
