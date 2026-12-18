// Source-graph bundle measurement for minimal vellar-sdk consumers (issues
// #1019 and #1025). Purely static: reads source files and walks their import
// graph — it never imports src/index.ts at runtime, so the check stays
// hermetic inside `npm test` and needs no build step and no bundler.
//
// "Bundle size" is the sum of byte lengths of the first-party `src/` modules in
// a consumer's transitive import graph (the consumer's own entry code is
// excluded). External packages are reported by name, not measured — they carry
// the dominant weight of the rpc subpath (@stellar/stellar-sdk) and are listed
// alongside the numbers in bundle-sizes.md.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Modules reachable only through the vellar-sdk/rpc subpath. */
export const RPC_SUBPATH_MODULES = ["src/rpc.ts", "src/balances-rpc.ts", "src/tx-rpc.ts"] as const;

/** Implementation marker for createRpcBalanceReader (issue #1019). */
export const RPC_BALANCE_READER_MARKER = "function createRpcBalanceReader";

/**
 * Documented expected ceiling for a minimal root-export consumer's bundle
 * (issue #1019): 307,200 bytes, about 27% headroom over the measured 241,742
 * bytes, so a routine addition does not trip it while an accidental re-export
 * of the rpc subpath or an unrelated bulk import does.
 */
export const ROOT_EXPORT_BUNDLE_CEILING_BYTES = 307_200;

export interface ConsumerBundle {
  /** Entry file walked, repo-relative. */
  entry: string;
  /** First-party src/ modules in the transitive import graph, sorted. */
  sdkFiles: string[];
  /** Sum of sdkFiles byte lengths. */
  sizeBytes: number;
  /** Bare package specifiers left untraversed, sorted. */
  externals: string[];
  /** Specifiers that resolved to no file, sorted. */
  unresolved: string[];
  /** Members of RPC_SUBPATH_MODULES present in sdkFiles, sorted. */
  rpcModules: string[];
  /** Concatenated sources of sdkFiles. */
  sdkText: string;
}

/**
 * Specifiers of every import/export-from statement on non-comment lines.
 * Module specifiers never contain spaces, which keeps doc-comment prose that
 * quotes an import from being treated as an edge.
 */
export function extractImportSpecifiers(source: string): string[] {
  const specs: string[] = [];
  for (const line of source.split("\n")) {
    const trimmed = line.trimStart();
    if (trimmed.startsWith("*") || trimmed.startsWith("//") || trimmed.startsWith("/*")) {
      continue;
    }
    for (const match of line.matchAll(/(?:from|import)\s*["']([^"'\s]+)["']/g)) {
      specs.push(match[1] as string);
    }
  }
  return specs;
}

type Resolved =
  | { kind: "local"; file: string }
  | { kind: "external"; spec: string }
  | { kind: "unresolved"; spec: string };

function toRepoRelative(repoRoot: string, absolute: string): string {
  return path.relative(repoRoot, absolute).split(path.sep).join("/");
}

function packageSource(spec: string, repoRoot: string): string | undefined {
  if (spec !== "vellar-sdk" && !spec.startsWith("vellar-sdk/")) {
    return undefined;
  }
  const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8")) as {
    exports: Record<string, { source?: string } | string>;
  };
  const subpath = spec === "vellar-sdk" ? "." : `./${spec.slice("vellar-sdk/".length)}`;
  const entry = pkg.exports[subpath];
  const source = typeof entry === "string" ? entry : entry?.source;
  return source === undefined ? undefined : source.replace(/^\.\//, "");
}

function resolveSpecifier(fromFile: string, spec: string, repoRoot: string): Resolved {
  const source = packageSource(spec, repoRoot);
  if (source !== undefined) {
    return { kind: "local", file: source };
  }
  if (spec === "vellar-sdk" || spec.startsWith("vellar-sdk/")) {
    return { kind: "unresolved", spec };
  }
  if (!spec.startsWith("./") && !spec.startsWith("../")) {
    return { kind: "external", spec };
  }
  const base = path.resolve(repoRoot, path.dirname(fromFile), spec);
  const candidates = spec.endsWith(".ts") || spec.endsWith(".js") ? [base] : [base, `${base}.ts`, path.join(base, "index.ts")];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return { kind: "local", file: toRepoRelative(repoRoot, candidate) };
    }
  }
  return { kind: "unresolved", spec };
}

export function bundleConsumer(entry: string, repoRoot: string = REPO_ROOT): ConsumerBundle {
  const queue = [entry];
  const seen = new Set<string>();
  const externals = new Set<string>();
  const unresolved = new Set<string>();
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (seen.has(file)) {
      continue;
    }
    seen.add(file);
    const source = readFileSync(path.join(repoRoot, file), "utf8");
    for (const spec of extractImportSpecifiers(source)) {
      const resolved = resolveSpecifier(file, spec, repoRoot);
      if (resolved.kind === "external") {
        externals.add(resolved.spec);
      } else if (resolved.kind === "unresolved") {
        unresolved.add(resolved.spec);
      } else if (!seen.has(resolved.file)) {
        queue.push(resolved.file);
      }
    }
  }
  const sdkFiles = [...seen].filter((file) => file.startsWith("src/")).sort();
  const buffers = sdkFiles.map((file) => readFileSync(path.join(repoRoot, file)));
  const sizeBytes = buffers.reduce((total, buffer) => total + buffer.length, 0);
  const rpcModules = RPC_SUBPATH_MODULES.filter((module) => sdkFiles.includes(module)).sort();
  return {
    entry,
    sdkFiles,
    sizeBytes,
    externals: [...externals].sort(),
    unresolved: [...unresolved].sort(),
    rpcModules,
    sdkText: buffers.map((buffer) => buffer.toString("utf8")).join("\n"),
  };
}

export const CONSUMER_VARIANTS = {
  "root-export-alone": "contrib/vellar-sdk-1019-1023-1024-1025/fixtures/consumer-root.ts",
  "root-plus-balances": "contrib/vellar-sdk-1019-1023-1024-1025/fixtures/consumer-root-and-balances.ts",
  "root-plus-rpc": "contrib/vellar-sdk-1019-1023-1024-1025/fixtures/consumer-root-and-rpc.ts",
  "balances-subpath-alone": "contrib/vellar-sdk-1019-1023-1024-1025/fixtures/consumer-balances.ts",
  "rpc-subpath-alone": "contrib/vellar-sdk-1019-1023-1024-1025/fixtures/consumer-rpc.ts",
} as const;

export function measureVariant(name: keyof typeof CONSUMER_VARIANTS): ConsumerBundle {
  return bundleConsumer(CONSUMER_VARIANTS[name]);
}

export interface RootBundleCheck {
  ok: boolean;
  measuredBytes: number;
  ceilingBytes: number;
  violations: string[];
  bundle: ConsumerBundle;
}

/**
 * Build verification for a minimal consumer of the root vellar-sdk export
 * (issue #1019): the bundle must contain no code unique to the rpc subpath
 * (in particular no createRpcBalanceReader implementation) and must stay
 * within the documented expected ceiling.
 */
export function checkRootExportBundle(options?: {
  entry?: string;
  ceilingBytes?: number;
  repoRoot?: string;
}): RootBundleCheck {
  const entry = options?.entry ?? CONSUMER_VARIANTS["root-export-alone"];
  const ceilingBytes = options?.ceilingBytes ?? ROOT_EXPORT_BUNDLE_CEILING_BYTES;
  const bundle = bundleConsumer(entry, options?.repoRoot);
  const violations: string[] = [];
  for (const module of bundle.rpcModules) {
    violations.push(`rpc subpath module present in root export bundle: ${module}`);
  }
  if (bundle.sdkText.includes(RPC_BALANCE_READER_MARKER)) {
    violations.push(`rpc balance reader implementation present in bundle: ${RPC_BALANCE_READER_MARKER}`);
  }
  if (bundle.sizeBytes > ceilingBytes) {
    violations.push(`bundle size ${bundle.sizeBytes} exceeds documented ceiling ${ceilingBytes}`);
  }
  return {
    ok: violations.length === 0,
    measuredBytes: bundle.sizeBytes,
    ceilingBytes,
    violations,
    bundle,
  };
}
