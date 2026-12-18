// Drift check (issue #1025): the measured bundle sizes documented in
// bundle-sizes.md must match the sizes the shared bundle-size tests measure.
// This runs in `npm test`, so CI fails whenever a source change moves a
// measured size without updating the doc page (or vice versa).

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CONSUMER_VARIANTS, bundleConsumer } from "./bundle-consumer";

const DOC_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "bundle-sizes.md");

function parseDocumentedSizes(): Record<string, number> {
  const doc = readFileSync(DOC_PATH, "utf8");
  const block = /<!-- bundle-size-measurements:start -->([\s\S]*?)<!-- bundle-size-measurements:end -->/.exec(doc);
  if (!block) {
    throw new Error(`bundle-sizes.md has no bundle-size-measurements block at ${DOC_PATH}`);
  }
  const sizes: Record<string, number> = {};
  for (const line of (block[1] as string).split("\n")) {
    const match = /^([a-z0-9-]+)-bytes:\s*(\d+)\s*$/.exec(line.trim());
    if (match) {
      sizes[match[1] as string] = Number(match[2]);
    }
  }
  return sizes;
}

describe("bundle-sizes.md drift check (#1025)", () => {
  const documented = parseDocumentedSizes();

  it("documents exactly the consumer variants the bundle-size tests measure", () => {
    expect(Object.keys(documented).sort()).toEqual(Object.keys(CONSUMER_VARIANTS).sort());
  });

  for (const name of Object.keys(CONSUMER_VARIANTS)) {
    it(`matches the measured size for ${name}`, () => {
      const measured = bundleConsumer(CONSUMER_VARIANTS[name as keyof typeof CONSUMER_VARIANTS]);
      expect(documented[name], `documented bytes for ${name}`).toBe(measured.sizeBytes);
    });
  }
});
