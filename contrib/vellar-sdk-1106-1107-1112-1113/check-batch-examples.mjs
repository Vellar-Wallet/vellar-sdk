#!/usr/bin/env node
/**
 * CI check for issue #1106: build (typecheck) and run every contrib example
 * added in this batch — the `contrib/vellar-sdk-11\d\d-...` folders (issues
 * #1100-#1124) — against mocked/local-only dependencies.
 *
 * Scope decision: "run" here means running each folder's own vitest suite
 * (which mocks every external dependency — Friendbot, Horizon, the signer),
 * not invoking each example's main() directly, since several of those
 * main()s intentionally hit live network endpoints (real Friendbot, real
 * Horizon testnet) when run standalone — appropriate for a developer running
 * the example by hand, never for CI. "Build" means `tsc --noEmit` against
 * each file, since contrib/ is excluded from the root tsconfig.json's
 * "include" and so is not covered by `npm run typecheck`.
 *
 * Usage: node contrib/vellar-sdk-1106-1107-1112-1113/check-batch-examples.mjs
 */

import { execFileSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const contribDir = path.join(root, "contrib");
const NPX = "npx";

/** Batch folders: contrib/vellar-sdk-11xx(-11yy...)*, issues #1100-#1124. */
export function discoverBatchFolders(dir = contribDir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries
    .filter((name) => /^vellar-sdk-11\d{2}(-11\d{2})*$/.test(name))
    .map((name) => path.join(dir, name))
    .filter((p) => {
      try {
        return statSync(p).isDirectory();
      } catch {
        return false;
      }
    });
}

/** Non-test, non-script .ts files directly inside a batch folder. */
export function exampleFilesIn(folder) {
  return readdirSync(folder)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => path.join(folder, f));
}

/** `tsc --noEmit` against one file, using the root tsconfig's compiler
 * options (contrib isn't in its "include", so we pass the file explicitly). */
export function typecheckFile(file) {
  try {
    execFileSync(
      NPX,
      ["tsc", "--noEmit", "--skipLibCheck", "--module", "ESNext", "--moduleResolution", "Bundler", "--target", "ES2022", file],
      { cwd: root, stdio: "pipe" },
    );
    return { success: true };
  } catch (err) {
    return { success: false, error: err.stdout?.toString() ?? err.message };
  }
}

/** Runs a batch folder's own vitest suite (all its *.test.ts files). */
export function runFolderTests(folder) {
  const relative = path.relative(root, folder);
  try {
    execFileSync(NPX, ["vitest", "run", relative], { cwd: root, stdio: "pipe" });
    return { success: true };
  } catch (err) {
    return { success: false, error: err.stdout?.toString() ?? err.message };
  }
}

export function main() {
  const folders = discoverBatchFolders();
  if (folders.length === 0) {
    console.log("No contrib/vellar-sdk-11xx batch folders found — nothing to check.");
    return 0;
  }

  let failures = 0;
  for (const folder of folders) {
    const name = path.basename(folder);
    console.log(`\n== ${name} ==`);

    for (const file of exampleFilesIn(folder)) {
      const result = typecheckFile(file);
      if (result.success) {
        console.log(`  ✓ typecheck ${path.basename(file)}`);
      } else {
        failures++;
        console.error(`  ✗ typecheck ${path.basename(file)} FAILED`);
        console.error(result.error);
      }
    }

    const testResult = runFolderTests(folder);
    if (testResult.success) {
      console.log(`  ✓ vitest run ${name}`);
    } else {
      failures++;
      console.error(`  ✗ vitest run ${name} FAILED`);
      console.error(testResult.error);
    }
  }

  if (failures > 0) {
    console.error(`\n❌ FAILED: ${failures} check(s) failed across ${folders.length} batch folder(s).`);
    return 1;
  }
  console.log(`\n✅ All ${folders.length} batch folder(s) built and ran cleanly.`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = main();
}
