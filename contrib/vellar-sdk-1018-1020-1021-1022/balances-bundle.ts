// Real-bundler verification for the vellar-sdk/balances subpath (issue #1018).
//
// Unlike the source-graph walk in ../vellar-sdk-1019-1023-1024-1025/, this
// bundles a minimal consumer with esbuild (the bundler tsup itself runs on) and
// inspects what actually lands in the output: the esbuild metafile lists every
// input module, so "no stellar-sdk" is checked against real bundler output, not
// against a guess at the import graph.
//
// Hermetic: esbuild is already a dev dependency through tsup, bundling is
// in-memory (`write: false`), and there is no network and no build step.

import { build } from "esbuild";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const HERE = "contrib/vellar-sdk-1018-1020-1021-1022";

/**
 * Documented expected ceiling for the minified vellar-sdk/balances consumer:
 * 2,048 bytes. The measured size is 1,063 bytes (1,061 from the built dist), so this leaves roughly
 * 2x headroom: adding a helper does not trip it, pulling in a dependency or a
 * large module does. Raise it only deliberately, in a reviewed change, and
 * update the number in advanced.md (see proposed/website-advanced.patch).
 */
export const BALANCES_BUNDLE_CEILING_BYTES = 2_048;

export const BALANCES_ONLY_ENTRY = `${HERE}/fixtures/consumer-balances-only.ts`;
/** Positive control: imports the RPC reader, so stellar-sdk MUST show up. */
export const RPC_READER_ENTRY = `${HERE}/fixtures/consumer-rpc-reader.ts`;

export interface BundleResult {
  entry: string;
  /** Minified output size in bytes. */
  sizeBytes: number;
  /** Repo-relative path of every module esbuild put in the bundle, sorted. */
  inputs: string[];
  /** Inputs that live under node_modules, sorted. */
  dependencyInputs: string[];
  /** Inputs belonging to @stellar/stellar-sdk (or its former @stellar/stellar-base), sorted. */
  stellarSdkInputs: string[];
  /** The minified bundle text. */
  code: string;
}

export interface BundleOptions {
  /** Defaults to the repo root. */
  repoRoot?: string;
  /** Bundle a built dist file instead of resolving vellar-sdk/* to src/. */
  useDist?: boolean;
}

function aliases(repoRoot: string, useDist: boolean): Record<string, string> {
  const dir = useDist ? "dist" : "src";
  const ext = useDist ? "js" : "ts";
  return {
    "vellar-sdk/balances": path.join(repoRoot, dir, `balances.${ext}`),
    "vellar-sdk/rpc": path.join(repoRoot, dir, `rpc.${ext}`),
  };
}

const STELLAR_SDK_INPUT = /node_modules\/@stellar\/stellar-(sdk|base)\//;

export async function bundleConsumer(entry: string, options: BundleOptions = {}): Promise<BundleResult> {
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const result = await build({
    entryPoints: [path.join(repoRoot, entry)],
    absWorkingDir: repoRoot,
    bundle: true,
    write: false,
    minify: true,
    format: "esm",
    platform: "browser",
    metafile: true,
    logLevel: "silent",
    alias: aliases(repoRoot, options.useDist ?? false),
  });
  const output = result.outputFiles[0];
  if (!output) {
    throw new Error(`esbuild produced no output for ${entry}`);
  }
  const inputs = Object.keys(result.metafile.inputs).sort();
  return {
    entry,
    sizeBytes: output.contents.length,
    inputs,
    dependencyInputs: inputs.filter((input) => input.includes("node_modules/")),
    stellarSdkInputs: inputs.filter((input) => STELLAR_SDK_INPUT.test(input)),
    code: output.text,
  };
}

export interface BalancesBundleCheck {
  ok: boolean;
  measuredBytes: number;
  ceilingBytes: number;
  violations: string[];
  bundle: BundleResult;
}

/**
 * Build verification for a consumer of vellar-sdk/balances alone: the bundle
 * must contain no stellar-sdk module code and must stay within the documented
 * ceiling.
 */
export async function checkBalancesBundle(options: BundleOptions & {
  entry?: string;
  ceilingBytes?: number;
} = {}): Promise<BalancesBundleCheck> {
  const entry = options.entry ?? BALANCES_ONLY_ENTRY;
  const ceilingBytes = options.ceilingBytes ?? BALANCES_BUNDLE_CEILING_BYTES;
  const bundle = await bundleConsumer(entry, options);
  const violations: string[] = [];
  if (bundle.stellarSdkInputs.length > 0) {
    violations.push(
      `stellar-sdk code present in bundle: ${bundle.stellarSdkInputs.length} module(s), first ${bundle.stellarSdkInputs[0]}`,
    );
  }
  for (const input of bundle.dependencyInputs) {
    if (!bundle.stellarSdkInputs.includes(input)) {
      violations.push(`unexpected dependency in bundle: ${input}`);
    }
  }
  if (bundle.sizeBytes > ceilingBytes) {
    violations.push(`bundle size ${bundle.sizeBytes} bytes exceeds documented ceiling ${ceilingBytes} bytes`);
  }
  return { ok: violations.length === 0, measuredBytes: bundle.sizeBytes, ceilingBytes, violations, bundle };
}

/** Path of the built balances entry, when `npm run build` has produced it. */
export function builtBalancesPath(repoRoot: string = REPO_ROOT): string | undefined {
  const file = path.join(repoRoot, "dist", "balances.js");
  return existsSync(file) ? file : undefined;
}
