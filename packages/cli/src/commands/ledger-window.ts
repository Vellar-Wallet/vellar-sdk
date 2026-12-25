import { Command } from "commander";
import { StrKey } from "@stellar/stellar-sdk";

/**
 * Tumbling-window estimate helper. Real enforcement is on-chain inside the
 * spending-limit policy; this is a local estimate of remaining budget.
 */
export interface TumblingWindowEstimate {
  agent: string;
  ceilingStroops: bigint;
  spentStroops: bigint;
  remainingStroops: bigint;
  windowMs: number;
  windowStartMs: number;
  resetsAtMs: number;
  estimateOnly: true;
}

export function estimateTumblingWindowRemaining(opts: {
  agent: string;
  ceilingStroops?: bigint;
  windowMs?: number;
  spentStroops?: bigint;
  windowStartMs?: number;
  nowMs?: number;
}): TumblingWindowEstimate {
  const ceilingStroops = opts.ceilingStroops ?? 50_000_000n;
  const windowMs = opts.windowMs ?? 60_000;
  const nowMs = opts.nowMs ?? Date.now();
  let windowStartMs = opts.windowStartMs ?? nowMs;
  let spentStroops = opts.spentStroops ?? 0n;

  if (nowMs - windowStartMs >= windowMs) {
    windowStartMs = nowMs;
    spentStroops = 0n;
  }

  const remainingStroops = spentStroops >= ceilingStroops ? 0n : ceilingStroops - spentStroops;
  return {
    agent: opts.agent,
    ceilingStroops,
    spentStroops,
    remainingStroops,
    windowMs,
    windowStartMs,
    resetsAtMs: windowStartMs + windowMs,
    estimateOnly: true,
  };
}

export function makeLedgerWindowCommand(): Command {
  return new Command("ledger-window")
    .description(
      "Estimate remaining tumbling-window budget for an agent key. Estimate only; enforcement is on-chain.",
    )
    .argument("<agent-key>", "Agent account or contract address")
    .option("--spent <stroops>", "Spend already recorded in the current window", "0")
    .option("--ceiling <stroops>", "Window ceiling in stroops", "50000000")
    .option("--window-ms <ms>", "Tumbling window length in milliseconds", "60000")
    .option("--window-start <ms>", "Epoch ms when the current window started")
    .option("--json", "Output raw JSON")
    .action(
      (
        agentKey: string,
        opts: {
          spent: string;
          ceiling: string;
          windowMs: string;
          windowStart?: string;
          json?: boolean;
        },
      ) => {
        if (!StrKey.isValidEd25519PublicKey(agentKey) && !StrKey.isValidContract(agentKey)) {
          console.error(`Error: '${agentKey}' is not a Stellar account or contract address.`);
          process.exit(1);
          return;
        }
        const estimate = estimateTumblingWindowRemaining({
          agent: agentKey,
          spentStroops: BigInt(opts.spent),
          ceilingStroops: BigInt(opts.ceiling),
          windowMs: Number(opts.windowMs),
          windowStartMs: opts.windowStart ? Number(opts.windowStart) : Date.now(),
        });
        if (opts.json) {
          console.log(
            JSON.stringify(
              {
                ...estimate,
                ceilingStroops: estimate.ceilingStroops.toString(),
                spentStroops: estimate.spentStroops.toString(),
                remainingStroops: estimate.remainingStroops.toString(),
              },
              null,
              2,
            ),
          );
          return;
        }
        console.log(`Agent:      ${estimate.agent}`);
        console.log(`Remaining:  ${estimate.remainingStroops} stroops (estimate only)`);
        console.log(`Spent:      ${estimate.spentStroops} / ${estimate.ceilingStroops}`);
        console.log(`Resets at:  ${new Date(estimate.resetsAtMs).toISOString()}`);
      },
    );
}
