// Tests for the VellarWallet doc-to-type consistency check (issues #1027, #1028).
//
// #1027: the real interface and the documented interface must agree on member
// names. #1028: the same comparison must name the specific out-of-sync member
// (including a deliberately undocumented fixture member) so a CI gate can fail
// clearly rather than with a generic diff.

import { describe, expect, it } from "vitest";
import {
  checkWalletInterfaceDocSync,
  compareMembers,
  extractInterfaceBody,
  formatMismatch,
  memberNamesFromBody,
  parseDocumentedInterface,
} from "./wallet-interface-doc-sync.mjs";

const documentedFence = `
\`\`\`ts
interface VellarWallet {
  readonly session: WalletSession | null;
  create(input?: { username?: string }): Promise<WalletSession>;
  connect(): Promise<WalletSession>;
  pay(input: PayInput): Promise<{ hash: string }>;
  readonly policies: PolicyFacade;
  readonly connector: WalletConnector;
  readonly payments: PaymentClient;
}
\`\`\`
`;

function names(...values: string[]): Set<string> {
  return new Set(values);
}

describe("extractInterfaceBody / memberNamesFromBody", () => {
  it("reads top-level members and ignores nested object-literal parameters", () => {
    const body = extractInterfaceBody(
      `interface VellarWallet {
  readonly session: WalletSession | null;
  create(input?: { username?: string }): Promise<WalletSession>;
}`,
      "VellarWallet",
    );
    expect(memberNamesFromBody(body)).toEqual(names("session", "create"));
  });

  it("ignores comments that look like members", () => {
    const body = extractInterfaceBody(
      `interface VellarWallet {
  // session: not a member
  /* connect(): also not a member */
  pay(input: PayInput): Promise<{ hash: string }>;
}`,
      "VellarWallet",
    );
    expect(memberNamesFromBody(body)).toEqual(names("pay"));
  });

  it("throws when the interface is absent", () => {
    expect(() => extractInterfaceBody("interface Other {}", "VellarWallet")).toThrow(
      /interface VellarWallet not found/,
    );
  });
});

describe("parseDocumentedInterface", () => {
  it("extracts the documented VellarWallet member names from a ts fence", () => {
    expect(parseDocumentedInterface(documentedFence, "VellarWallet")).toEqual(
      names("session", "create", "connect", "pay", "policies", "connector", "payments"),
    );
  });

  it("throws when no fence declares the interface", () => {
    expect(() => parseDocumentedInterface("no fences here", "VellarWallet")).toThrow(
      /documented interface VellarWallet not found/,
    );
  });
});

describe("compareMembers (#1027 happy path and failure modes)", () => {
  const real = names(
    "session",
    "create",
    "connect",
    "pay",
    "policies",
    "agents",
    "x402",
    "connector",
    "payments",
  );
  const documented = names(
    "session",
    "create",
    "connect",
    "pay",
    "policies",
    "connector",
    "payments",
  );

  it("passes when the documented interface matches the real type exactly", () => {
    const shared = names("session", "create", "connect", "pay", "policies", "connector", "payments");
    expect(compareMembers(shared, shared)).toEqual({
      missingFromType: [],
      undocumented: [],
    });
  });

  it("fails when a documented member is missing from the real type", () => {
    const result = compareMembers(names("session", "create"), names("session", "create", "pay"));
    expect(result.missingFromType).toEqual(["pay"]);
    expect(result.undocumented).toEqual([]);
  });

  it("fails when a real member is undocumented (#1028 fixture: brandNewMember)", () => {
    const withFixture = new Set([...real, "brandNewMember"]);
    const result = compareMembers(withFixture, documented);
    expect(result.undocumented).toEqual(["agents", "brandNewMember", "x402"]);
    expect(result.missingFromType).toEqual([]);
  });

  it("names the specific member in the failure text, not a generic diff", () => {
    const result = compareMembers(names("session", "brandNewMember"), names("session", "brandNewMember", "pay"));
    const text = formatMismatch(result, "src/client.ts");
    expect(text).toContain("`pay` is missing from the real type");
    expect(text).toContain("wallet-methods.md update");
  });
});

describe("live wallet-methods.md vs real VellarWallet (#1027)", () => {
  it("reports every member that is out of sync with the documented interface", () => {
    const result = checkWalletInterfaceDocSync();
    // The real type is authoritative; the check must at minimum see the core
    // paved-road members and must not claim a documented member is missing.
    expect(result.realMembers.has("session")).toBe(true);
    expect(result.realMembers.has("create")).toBe(true);
    expect(result.realMembers.has("connect")).toBe(true);
    expect(result.realMembers.has("pay")).toBe(true);
    expect(result.missingFromType).toEqual([]);

    // Known drift on `dev`: `agents` and `x402` ship on VellarWallet but are
    // not yet documented in wallet-methods.md. Until that doc update lands the
    // checker is expected to name them; this assertion documents the finding
    // (issue #1027) and will start failing if they are removed from the type
    // without being documented first.
    expect(result.undocumented).toEqual(["agents", "x402"]);
    expect(result.ok).toBe(false);
  });
});
