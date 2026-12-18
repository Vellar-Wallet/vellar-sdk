import { describe, expect, it } from "vitest";
import { readDocSource } from "./docs";
import { DOC_PAGES, getDocPage } from "./docs-registry";

const TRADEOFFS = "x402-classic-vs-smart-account";
const DECISION = "x402-choosing-a-path";
const BUYER_CLASSIC_URL =
  "https://github.com/Vellar-Wallet/vellar-facilitator/blob/main/examples/buyer-classic.mjs";

/**
 * #1038 / #1040 / #1041 — the x402 classic-path doc batch.
 *
 * Requirement checkers throw on a miss so the failure modes (page gone,
 * section gone, required framing dropped) are exercised explicitly, not just
 * the happy path.
 */

function requireHeading(source: string, heading: string): string {
  const match = source.match(new RegExp(`^#{2,3} ${escapeRegExp(heading)}\\s*$`, "m"));
  if (!match) throw new Error(`missing heading: ${heading}`);
  return match[0];
}

function requireContains(source: string, ...needles: string[]): void {
  for (const needle of needles) {
    if (!source.includes(needle)) throw new Error(`missing required text: ${needle}`);
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

describe("#1038 — classic vs smart-account tradeoffs page", () => {
  const source = readDocSource(TRADEOFFS);

  it("is registered in docs navigation under x402 Payments", () => {
    const page = getDocPage(TRADEOFFS);
    expect(page).toBeDefined();
    expect(page?.section).toBe("x402 Payments");
    expect(page?.tab).toBe("reference");
    expect(DOC_PAGES.filter((p) => p.slug === TRADEOFFS)).toHaveLength(1);
  });

  it("covers budget enforcement, auth-entry shape, and key infrastructure", () => {
    requireContains(
      source,
      "no on-chain budget enforcement",
      "simpler",
      "auth-entry signature shape",
      "Passkey",
      "agent-key",
    );
    requireHeading(source, "The tradeoffs");
  });

  it("states the SDK does not implement the classic path and defers to the facilitator example", () => {
    requireHeading(source, "This SDK does not implement the classic path");
    requireContains(source, "buyer-classic.mjs", BUYER_CLASSIC_URL, "Intentionally");
  });

  it("rejects a page that lost its required framing", () => {
    expect(() => requireHeading(source, "No such Heading")).toThrow(/missing heading/);
    expect(() => requireContains(source, "on-chain budget enforcement is optional")).toThrow(
      /missing required text/,
    );
  });
});

describe("#1041 — decision-guide page", () => {
  const source = readDocSource(DECISION);

  it("is registered in docs navigation under x402 Payments", () => {
    const page = getDocPage(DECISION);
    expect(page).toBeDefined();
    expect(page?.section).toBe("x402 Payments");
    expect(DOC_PAGES.filter((p) => p.slug === DECISION)).toHaveLength(1);
  });

  it("routes concrete questions to a clear recommendation", () => {
    requireHeading(source, "The questions");
    requireContains(
      source,
      "on-chain",
      "AI agent",
      "smart-account path",
      "classic-keypair path",
      BUYER_CLASSIC_URL,
    );
    requireHeading(source, "Recommendation summary");
  });

  it("is cross-linked from x402.md", () => {
    requireContains(readDocSource("x402"), `./${DECISION}.md`);
  });
});

describe("#1040 — buyer-classic.mjs cross-link in x402.md", () => {
  const source = readDocSource("x402");

  it("keeps the simpler auth-entry signature shape framing intact", () => {
    requireContains(source, "simpler auth-entry signature shape");
  });

  it("has a formatted cross-link section near the top of Enabling x402", () => {
    const enabling = source.indexOf("## Enabling x402");
    const section = requireHeading(source, "Classic keypair (no smart account)");
    expect(source.indexOf(section)).toBeGreaterThan(enabling);
    expect(source.indexOf(section) - enabling).toBeLessThan(200);
  });

  it("links to buyer-classic.mjs and describes what the example demonstrates", () => {
    requireContains(
      source,
      BUYER_CLASSIC_URL,
      "buyer-classic.mjs",
      "plain funded",
      "PAYMENT-SIGNATURE",
    );
  });

  it("rejects x402.md that dropped the cross-link or the framing", () => {
    expect(() => requireContains("no links here", BUYER_CLASSIC_URL)).toThrow(
      /missing required text/,
    );
    expect(() => requireHeading(source, "Classic keypair (missing)")).toThrow(/missing heading/);
  });
});
