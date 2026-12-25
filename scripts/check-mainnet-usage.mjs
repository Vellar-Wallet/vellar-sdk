// Flags direct use of the bare MAINNET constant in consumer-facing example
// code (#862). src/config.ts's own comments warn against spreading MAINNET
// directly — mainnetConfig() is the supported way to get a usable mainnet
// NetworkConfig, and warnIfMainnetSpread() already catches it at runtime
// (#861). This is the development-time counterpart: a contrib example or doc
// snippet that imports the bare MAINNET constant risks teaching readers the
// exact pattern the SDK discourages, even when nothing fails at test time.
//
// How: grep contrib/**/*.{ts,mjs} (excluding *.test.ts and src/config.ts's
// own definition) and every ```ts/```js fence in website/content/docs/**/*.md
// for an import that names MAINNET from the config module. Referencing
// MAINNET inside a test, or inside config.ts itself (where MAINNET is
// defined and mainnetConfig() legitimately reads it), is not a violation.

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Matches `import { ..., MAINNET, ... } from "...config"` (any import style,
// single or multi-line is not supported since every real usage in this repo
// is a single-line import — a multi-line import would simply not match and
// should be reported as a false negative via `send_feedback` if one appears).
const MAINNET_IMPORT_RE =
  /import\s*\{[^}]*\bMAINNET\b[^}]*\}\s*from\s*["'][^"']*(?:config|vellar-sdk)["']/;

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      yield* walk(full);
    } else {
      yield full;
    }
  }
}

/**
 * Violations in contrib/: any non-test .ts/.mjs file that imports the bare
 * MAINNET export from the config module.
 */
export function checkContribUsage(repoRoot = root) {
  const violations = [];
  for (const file of walk(path.join(repoRoot, "contrib"))) {
    if (!/\.(ts|mjs)$/.test(file)) continue;
    if (file.endsWith(".test.ts")) continue;
    const content = readFileSync(file, "utf8");
    if (MAINNET_IMPORT_RE.test(content)) {
      violations.push(path.relative(repoRoot, file).replace(/\\/g, "/"));
    }
  }
  return violations;
}

/**
 * Violations in docs: any fenced ```ts/```js/```typescript/```javascript code
 * block that imports the bare MAINNET export from the config module.
 */
export function checkDocsUsage(repoRoot = root) {
  const violations = [];
  for (const file of walk(path.join(repoRoot, "website/content/docs"))) {
    if (!file.endsWith(".md")) continue;
    const content = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    const fenceRe = /```(?:ts|js|typescript|javascript)\n([\s\S]*?)```/g;
    let match;
    while ((match = fenceRe.exec(content))) {
      if (MAINNET_IMPORT_RE.test(match[1])) {
        violations.push(path.relative(repoRoot, file).replace(/\\/g, "/"));
        break;
      }
    }
  }
  return violations;
}

export function checkMainnetUsage(repoRoot = root) {
  return { contrib: checkContribUsage(repoRoot), docs: checkDocsUsage(repoRoot) };
}

function main() {
  const { contrib, docs } = checkMainnetUsage();
  const violations = [...contrib, ...docs];
  if (violations.length > 0) {
    console.error("Bare MAINNET constant referenced in consumer-facing example code:");
    for (const file of violations) {
      console.error(`  - ${file}`);
    }
    console.error(
      "\nUse mainnetConfig({ rpcUrl, walletWasmHash }) instead of importing/spreading MAINNET " +
        "directly — see src/config.ts. If this file genuinely needs the bare constant (e.g. it " +
        "IS mainnetConfig's own implementation or test), exclude it in scripts/check-mainnet-usage.mjs.",
    );
    process.exitCode = 1;
    return;
  }
  console.log("No bare MAINNET usage found in contrib examples or docs snippets.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
