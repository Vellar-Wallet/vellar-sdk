import { Command } from "commander";
import {
  estimateTumblingWindow,
  TumblingWindowInputError,
  type TumblingWindowEstimate,
} from "./tumbling-window.js";

// `vellar ledger-window` — estimate the on-chain spending-limit window.
//
// Reads nothing from the chain. The operator supplies the policy's cap and
// window length plus what they know about the current window, and the command
// reports the remaining budget and the time until the next tumbling reset. That
// second figure answers "wait for a reset, or raise the limit?".

const UNIT_MS: Record<string, number> = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/** Parse `86400000`, `90s`, `15m`, `24h` or `1d` into milliseconds. */
export function parseDurationMs(raw: string): number {
  const match = /^(\d+)(ms|s|m|h|d)?$/.exec(raw.trim());
  if (!match) {
    throw new TumblingWindowInputError(
      `invalid window length "${raw}": use milliseconds or a number with ms, s, m, h or d`,
    );
  }
  const ms = Number(match[1]) * UNIT_MS[match[2] ?? "ms"]!;
  if (!Number.isSafeInteger(ms) || ms <= 0) {
    throw new TumblingWindowInputError(`invalid window length "${raw}": must be greater than zero`);
  }
  return ms;
}

/** Parse an ISO-8601 timestamp or epoch milliseconds. */
export function parseInstantMs(raw: string, label: string): number {
  const ms = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  if (!Number.isFinite(ms)) {
    throw new TumblingWindowInputError(`invalid ${label} "${raw}": use ISO-8601 or epoch milliseconds`);
  }
  return ms;
}

function parseBaseUnits(raw: string, label: string): bigint {
  if (!/^\d+$/.test(raw)) {
    throw new TumblingWindowInputError(
      `invalid ${label} "${raw}": must be a non-negative integer in the asset's base units`,
    );
  }
  return BigInt(raw);
}

/** Render a millisecond span as `1d 2h 3m 4s`, or `0s`. */
export function formatDuration(ms: number): string {
  if (ms < 1_000) return ms <= 0 ? "0s" : `${ms}ms`;
  const parts: string[] = [];
  let rest = Math.floor(ms / 1_000);
  for (const [unit, size] of [
    ["d", 86_400],
    ["h", 3_600],
    ["m", 60],
    ["s", 1],
  ] as const) {
    const n = Math.floor(rest / size);
    if (n > 0) parts.push(`${n}${unit}`);
    rest -= n * size;
  }
  return parts.join(" ");
}

export interface LedgerWindowOptions {
  cap: string;
  window: string;
  windowStart?: string;
  spent: string;
  now?: string;
  json?: boolean;
}

export interface LedgerWindowReport extends TumblingWindowEstimate {
  cap: bigint;
  windowMs: number;
  nowMs: number;
}

export function computeLedgerWindow(opts: LedgerWindowOptions, clock: () => number = Date.now): LedgerWindowReport {
  const cap = parseBaseUnits(opts.cap, "cap");
  const windowMs = parseDurationMs(opts.window);
  const spent = parseBaseUnits(opts.spent, "spent");
  const nowMs = opts.now !== undefined ? parseInstantMs(opts.now, "now") : clock();
  const windowStartMs =
    opts.windowStart !== undefined ? parseInstantMs(opts.windowStart, "window start") : undefined;

  const estimate = estimateTumblingWindow({
    cap,
    windowMs,
    spent,
    nowMs,
    ...(windowStartMs !== undefined ? { windowStartMs } : {}),
  });
  return { ...estimate, cap, windowMs, nowMs };
}

let clock: () => number = Date.now;

/** For testing: inject a fixed clock. Pass undefined to restore Date.now. */
export function setLedgerWindowClock(fn: (() => number) | undefined): void {
  clock = fn ?? Date.now;
}

export function makeLedgerWindowCommand(): Command {
  return new Command("ledger-window")
    .description(
      "Estimate remaining on-chain spending-limit budget and time until the next tumbling window reset",
    )
    .requiredOption("--cap <baseUnits>", "Policy cap per window, in the asset's base units")
    .requiredOption("--window <duration>", "Window length: milliseconds, or e.g. 90s, 15m, 24h, 1d")
    .option("--window-start <time>", "When the current window started (ISO-8601 or epoch ms)")
    .option("--spent <baseUnits>", "Spent so far in the current window", "0")
    .option("--now <time>", "Evaluate at this time instead of the system clock")
    .option("--json", "Output raw JSON")
    .action((opts: LedgerWindowOptions) => {
      try {
        const r = computeLedgerWindow(opts, clock);

        if (opts.json) {
          console.log(
            JSON.stringify(
              {
                cap: r.cap.toString(),
                windowMs: r.windowMs,
                spent: r.spent.toString(),
                remaining: r.remaining.toString(),
                msUntilReset: r.msUntilReset,
                windowEndsAt: r.windowEndsAtMs !== undefined ? new Date(r.windowEndsAtMs).toISOString() : null,
                rolledOver: r.rolledOver,
                estimate: true,
              },
              null,
              2,
            ),
          );
          return;
        }

        console.log("On-chain spending-limit window (estimate):");
        console.log(`  cap:              ${r.cap}`);
        console.log(`  spent:            ${r.spent}`);
        console.log(`  remaining:        ${r.remaining}`);
        console.log(`  time until reset: ${formatDuration(r.msUntilReset)}`);
        if (r.windowEndsAtMs !== undefined) {
          console.log(`  window ends at:   ${new Date(r.windowEndsAtMs).toISOString()}`);
        } else {
          console.log("  window ends at:   (no window open; the next spend starts one)");
        }
        if (r.rolledOver) {
          console.log("  note: the supplied window has elapsed, so its spend no longer counts");
        }
        console.log("This is an estimate from the values you supplied. Only the chain decides.");
      } catch (err) {
        console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
      }
    });
}
