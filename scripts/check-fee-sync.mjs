// Fails CI when the measured fee_charged ranges and suggested MAX_TX_FEE_STROOPS
// values documented in website/content/docs/reference/fees.md diverge from the
// SDK constants they are copied into (src/x402-budget-attributes.ts), so a
// future update to one side cannot silently leave the other stale (#866).
//
// How: extract both markdown tables from fees.md with a small, deliberately
// strict regex (fails loudly rather than silently matching nothing if the
// table's shape changes), then load the real SDK module's exports and compare
// every extracted number against MEASURED_MAX_TX_FEE_STROOPS and the actual
// output of suggestMaxTxFeeStroops() for each payment type — never a second
// hand-copied table, so this script cannot itself drift from the SDK.
//
// The SDK module is TypeScript. Node's own --experimental-strip-types only
// erases type annotations and cannot handle every TS feature this file's
// neighbors use (e.g. constructor parameter properties elsewhere in this
// same file), so loading it goes through esbuild's single-file transform
// (already a dependency, via vitest) instead — it actually compiles the
// syntax rather than only stripping types, and this module has no imports
// of its own to resolve, so a single-file transform is enough.

import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { transformSync } from "esbuild";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FEES_DOC = path.join(root, "website/content/docs/reference/fees.md");

// Keyed by the exact row label fees.md uses, mapped to the SDK's
// MeasuredFeePaymentType key — the one place that mapping is spelled out, so
// a renamed row or a renamed SDK key both fail loudly here instead of the
// regex silently matching nothing.
const ROW_TO_PAYMENT_TYPE = {
  "exact, classic keypair": "exact-classic",
  "exact, policy-governed smart account": "exact-policy-governed",
  "upto, smart account": "upto-smart-account",
};

/** Parses "23,059 to 28,711 stroops" or "85,999 stroops" into {low, high}. */
function parseStroopRange(cell) {
  const range = cell.match(/([\d,]+)\s+to\s+([\d,]+)\s*stroops/);
  if (range) {
    return { low: BigInt(range[1].replace(/,/g, "")), high: BigInt(range[2].replace(/,/g, "")) };
  }
  const single = cell.match(/([\d,]+)\s*stroops/);
  if (!single) {
    throw new Error(`could not parse a stroop amount out of: ${JSON.stringify(cell)}`);
  }
  const value = BigInt(single[1].replace(/,/g, ""));
  return { low: value, high: value };
}

/** Extracts the "Real measured fee_charged values" table: { [paymentType]: {low, high} }. */
export function extractMeasuredRanges(md) {
  const sectionMatch = md.match(/## Real measured fee_charged values\n\n([\s\S]*?)\n\n###/);
  if (!sectionMatch) {
    throw new Error('could not find the "Real measured fee_charged values" section in fees.md');
  }
  const tableMatch = sectionMatch[1].match(/\| Payment type \| fee_charged \| XLM equivalent \|\n([\s\S]*?)(?:\n\n|$)/);
  if (!tableMatch) {
    throw new Error('could not find the measured fee_charged table under that section in fees.md');
  }
  const rows = [...tableMatch[1].matchAll(/^\| (.+?) \| (.+?) \| .+? \|$/gm)].slice(1); // drop the --- separator row
  const result = {};
  for (const [, label, feeCell] of rows) {
    const paymentType = ROW_TO_PAYMENT_TYPE[label.trim()];
    if (!paymentType) {
      throw new Error(
        `fees.md measured table has a row this script doesn't recognise: ${JSON.stringify(label.trim())} ` +
          `— add it to ROW_TO_PAYMENT_TYPE in scripts/check-fee-sync.mjs if it's a real new payment type.`,
      );
    }
    result[paymentType] = parseStroopRange(feeCell);
  }
  return result;
}

/** Extracts the "Suggested MAX_TX_FEE_STROOPS" table: { [paymentType]: suggestedStroops }. */
export function extractSuggestedCeilings(md) {
  const tableMatch = md.match(/\| Payment type \| Measured fee \| Suggested `MAX_TX_FEE_STROOPS` \|\n([\s\S]*?)\n\n/);
  if (!tableMatch) {
    throw new Error('could not find the "Suggested MAX_TX_FEE_STROOPS" table in fees.md');
  }
  // No slice(1) needed here: the "| --- | --- | --- |" separator row has no
  // digits, so this digit-requiring pattern never matches it in the first
  // place (unlike extractMeasuredRanges's pattern, which matches any cell
  // and does need to drop the separator explicitly).
  const rows = [...tableMatch[1].matchAll(/^\| (.+?) \| .+? \| ([\d,]+) \|$/gm)];
  const result = {};
  for (const [, label, suggestedCell] of rows) {
    const paymentType = ROW_TO_PAYMENT_TYPE[label.trim()];
    if (!paymentType) {
      throw new Error(
        `fees.md suggested-ceiling table has a row this script doesn't recognise: ${JSON.stringify(label.trim())}`,
      );
    }
    result[paymentType] = BigInt(suggestedCell.replace(/,/g, ""));
  }
  return result;
}

export async function checkSync() {
  // Normalize CRLF: this file is checked out with \r\n on some platforms,
  // which would otherwise silently break every \n-anchored regex below.
  const md = readFileSync(FEES_DOC, "utf8").replace(/\r\n/g, "\n");
  const docMeasured = extractMeasuredRanges(md);
  const docSuggested = extractSuggestedCeilings(md);

  const sdkData = loadSdkFeeData(Object.values(ROW_TO_PAYMENT_TYPE));

  const mismatches = [];
  for (const paymentType of Object.values(ROW_TO_PAYMENT_TYPE)) {
    const sdk = sdkData.measured[paymentType];
    const doc = docMeasured[paymentType];
    if (!sdk) {
      mismatches.push(`MEASURED_MAX_TX_FEE_STROOPS has no entry for "${paymentType}" (present in fees.md)`);
      continue;
    }
    if (!doc) {
      mismatches.push(`fees.md's measured table has no row for "${paymentType}" (present in MEASURED_MAX_TX_FEE_STROOPS)`);
      continue;
    }
    if (BigInt(sdk.low) !== doc.low || BigInt(sdk.high) !== doc.high) {
      mismatches.push(
        `measured range for "${paymentType}": fees.md says ${doc.low}-${doc.high}, ` +
          `MEASURED_MAX_TX_FEE_STROOPS says ${sdk.low}-${sdk.high}`,
      );
    }

    const sdkSuggested = BigInt(sdkData.suggested[paymentType]);
    const docSuggestedValue = docSuggested[paymentType];
    if (docSuggestedValue === undefined) {
      mismatches.push(`fees.md's suggested-ceiling table has no row for "${paymentType}"`);
    } else if (sdkSuggested !== docSuggestedValue) {
      mismatches.push(
        `suggested MAX_TX_FEE_STROOPS for "${paymentType}": fees.md says ${docSuggestedValue}, ` +
          `suggestMaxTxFeeStroops("${paymentType}") returns ${sdkSuggested}`,
      );
    }
  }
  return mismatches;
}

/**
 * Loads MEASURED_MAX_TX_FEE_STROOPS and the real suggestMaxTxFeeStroops()
 * output for each payment type out of the actual SDK module: transforms
 * src/x402-budget-attributes.ts to plain JS with esbuild (single file, no
 * imports to resolve), writes it to a temp file, then imports and calls it
 * from a child Node process. Returns bigints serialized as strings (JSON
 * has no bigint), converted back to BigInt by the caller.
 */
function loadSdkFeeData(paymentTypes) {
  const sourcePath = path.join(root, "src/x402-budget-attributes.ts");
  const ts = readFileSync(sourcePath, "utf8");
  const { code: js } = transformSync(ts, { loader: "ts", format: "esm" });

  const tmpDir = mkdtempSync(path.join(tmpdir(), "vellar-fee-sync-"));
  const tmpFile = path.join(tmpDir, "x402-budget-attributes.mjs");
  try {
    writeFileSync(tmpFile, js);
    const program = `
      import { MEASURED_MAX_TX_FEE_STROOPS, suggestMaxTxFeeStroops } from ${JSON.stringify(
        pathToFileURL(tmpFile).href,
      )};
      const paymentTypes = ${JSON.stringify(paymentTypes)};
      const measured = {};
      const suggested = {};
      for (const pt of paymentTypes) {
        const m = MEASURED_MAX_TX_FEE_STROOPS[pt];
        if (m) measured[pt] = { low: m.low.toString(), high: m.high.toString() };
        suggested[pt] = suggestMaxTxFeeStroops(pt).toString();
      }
      console.log(JSON.stringify({ measured, suggested }));
    `;
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", program], {
      cwd: root,
      encoding: "utf8",
    });
    return JSON.parse(out);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  let mismatches;
  try {
    mismatches = await checkSync();
  } catch (err) {
    console.error(`fee-sync check failed to run: ${err.message}`);
    process.exit(1);
  }
  if (mismatches.length > 0) {
    console.error("fees.md and src/x402-budget-attributes.ts have drifted apart:\n");
    for (const m of mismatches) console.error(`  - ${m}`);
    console.error(
      "\nUpdate fees.md and MEASURED_MAX_TX_FEE_STROOPS together in the same change — " +
        "see website/content/docs/reference/fee-helpers.md.",
    );
    process.exit(1);
  }
  console.log("fees.md and src/x402-budget-attributes.ts agree");
}

// Only run when invoked directly, so tests can import checkSync/extract*
// without this module's own import.meta.url check misfiring under vitest.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
