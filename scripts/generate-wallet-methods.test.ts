// Tests for the wallet-methods.md doc generator (#1036). The generator
// introspects the real `VellarWallet` interface in src/client.ts, so these
// tests exercise it against that real source: the output must include every
// current member with its correct signature, and regenerating must never
// touch hand-written prose outside the generated markers.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  applyGeneratedSection,
  BEGIN_MARKER,
  checkWalletMethodsPage,
  END_MARKER,
  extractWalletMembers,
  generateWalletMethodsPage,
  renderGeneratedSection,
} from "./generate-wallet-methods.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const realSource = readFileSync(join(root, "src/client.ts"), "utf8");
const realPage = readFileSync(join(root, "website/content/docs/wallet-methods.md"), "utf8");

// The current VellarWallet surface. If this list needs updating, the page's
// generated section needs regenerating in the same pull request.
const EXPECTED_MEMBERS: ReadonlyArray<{ name: string; signature: string }> = [
  { name: "session", signature: "readonly session: WalletSession | null" },
  {
    name: "create",
    signature: "create(input?: { username?: string }): Promise<WalletSession>",
  },
  { name: "connect", signature: "connect(): Promise<WalletSession>" },
  { name: "pay", signature: "pay(input: PayInput): Promise<{ hash: string }>" },
  { name: "policies", signature: "readonly policies: PolicyFacade" },
  { name: "agents", signature: "readonly agents: AgentsFacade" },
  { name: "x402", signature: "readonly x402: X402Client" },
  { name: "connector", signature: "readonly connector: WalletConnector" },
  { name: "payments", signature: "readonly payments: PaymentClient" },
];

const PAGE_TEMPLATE = `# Wallet Methods

Hand-written intro that must survive regeneration.

${BEGIN_MARKER}
placeholder
${END_MARKER}

## Hand-written section

Hand-written body that must survive regeneration.
`;

describe("extractWalletMembers", () => {
  it("returns every current VellarWallet member with its correct signature", () => {
    const members = extractWalletMembers(realSource);

    expect(members.map((m) => m.name)).toEqual(EXPECTED_MEMBERS.map((m) => m.name));
    expect(members.map((m) => m.signature)).toEqual(EXPECTED_MEMBERS.map((m) => m.signature));
  });

  it("carries each member's JSDoc as its description", () => {
    const members = extractWalletMembers(realSource);
    const byName = new Map(members.map((m) => [m.name, m]));

    expect(byName.get("session")?.description).toBe(
      "The current session, or null before create/connect.",
    );
    expect(byName.get("create")?.description).toBe(
      "Register a passkey and create the smart account. Prompts WebAuthn.",
    );
    expect(byName.get("pay")?.description).toContain(
      "Signing is ALWAYS explicit — this resolves only after the user approves",
    );
  });

  it("throws when the source has no VellarWallet interface", () => {
    expect(() => extractWalletMembers("export interface Other {}")).toThrow(
      /could not find `export interface VellarWallet`/,
    );
  });
});

describe("renderGeneratedSection", () => {
  it("includes every current member with its signature and description", () => {
    const section = renderGeneratedSection(extractWalletMembers(realSource));

    expect(section.startsWith(BEGIN_MARKER)).toBe(true);
    expect(section.endsWith(END_MARKER)).toBe(true);
    for (const { signature } of EXPECTED_MEMBERS) {
      expect(section).toContain(signature);
    }
  });
});

describe("applyGeneratedSection", () => {
  it("replaces only the generated section and preserves hand-written prose", () => {
    const section = renderGeneratedSection(extractWalletMembers(realSource));
    const updated = applyGeneratedSection(PAGE_TEMPLATE, section);

    expect(updated).toContain("Hand-written intro that must survive regeneration.");
    expect(updated).toContain("## Hand-written section");
    expect(updated).toContain("Hand-written body that must survive regeneration.");
    expect(updated).not.toContain("placeholder");
  });

  it("throws when the generated markers are missing", () => {
    expect(() => applyGeneratedSection("# No markers here\n", "x")).toThrow(/missing the/);
  });
});

describe("checkWalletMethodsPage", () => {
  it("passes for the committed wallet-methods.md", () => {
    expect(checkWalletMethodsPage({ source: realSource, page: realPage })).toEqual({ ok: true });
  });

  it("fails when the page is missing the generated markers", () => {
    expect(checkWalletMethodsPage({ source: realSource, page: "# No markers\n" })).toEqual({
      ok: false,
      reason: expect.stringContaining("missing the"),
    });
  });
});

describe("generateWalletMethodsPage", () => {
  it("is idempotent on the committed page", () => {
    const once = generateWalletMethodsPage(realSource, realPage);
    const twice = generateWalletMethodsPage(realSource, once);
    expect(twice).toBe(once);
  });
});

// Fixtures for the CI drift check: a VellarWallet interface before and after a
// deliberately undocumented new member (`backup`) is added. The committed page
// is generated from the first, so checking it against the second must fail —
// exactly the silent drift the CI step exists to catch.
const FIXTURE_SOURCE = `
export interface VellarWallet {
  /** The current session, or null before create/connect. */
  readonly session: WalletSession | null;
  /** Register a passkey and create the smart account. */
  create(input?: { username?: string }): Promise<WalletSession>;
}
`;

const FIXTURE_SOURCE_WITH_UNDOCUMENTED_MEMBER = `
export interface VellarWallet {
  /** The current session, or null before create/connect. */
  readonly session: WalletSession | null;
  /** Register a passkey and create the smart account. */
  create(input?: { username?: string }): Promise<WalletSession>;
  backup(): Promise<void>;
}
`;

describe("CI drift check", () => {
  it("catches a new, undocumented member the committed page does not document", () => {
    const page = generateWalletMethodsPage(FIXTURE_SOURCE, PAGE_TEMPLATE);

    expect(checkWalletMethodsPage({ source: FIXTURE_SOURCE, page })).toEqual({ ok: true });
    expect(checkWalletMethodsPage({ source: FIXTURE_SOURCE_WITH_UNDOCUMENTED_MEMBER, page })).toEqual(
      {
        ok: false,
        reason: expect.stringContaining("does not match"),
      },
    );
  });

  it("still generates the undocumented member without a description", () => {
    const section = renderGeneratedSection(
      extractWalletMembers(FIXTURE_SOURCE_WITH_UNDOCUMENTED_MEMBER),
    );
    expect(section).toContain("backup(): Promise<void>;");
    expect(section).toContain("**`create(input?: { username?: string }): Promise<WalletSession>;`**");
  });
});
