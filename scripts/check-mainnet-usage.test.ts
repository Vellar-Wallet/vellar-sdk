import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { checkContribUsage, checkDocsUsage, checkMainnetUsage } from "./check-mainnet-usage.mjs";

describe("check-mainnet-usage against the real repo (#862)", () => {
  it("finds no violations in contrib/ or website/content/docs/", () => {
    expect(checkMainnetUsage()).toEqual({ contrib: [], docs: [] });
  });
});

describe("check-mainnet-usage against a scratch tree", () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = mkdtempSync(path.join(os.tmpdir(), "check-mainnet-usage-"));
    mkdirSync(path.join(tmpRoot, "contrib", "examples", "ok"), { recursive: true });
    mkdirSync(path.join(tmpRoot, "website", "content", "docs"), { recursive: true });
  });

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("flags a non-test contrib file that imports bare MAINNET", () => {
    const file = path.join(tmpRoot, "contrib", "examples", "ok", "bad.ts");
    writeFileSync(
      file,
      'import { MAINNET } from "../../../src/config";\nconsole.log(MAINNET.networkPassphrase);\n',
    );
    const violations = checkContribUsage(tmpRoot);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatch(/bad\.ts$/);
  });

  it("does not flag a *.test.ts file that imports bare MAINNET", () => {
    const file = path.join(tmpRoot, "contrib", "examples", "ok", "bad.test.ts");
    writeFileSync(file, 'import { MAINNET } from "../../../src/config";\n');
    expect(checkContribUsage(tmpRoot)).toEqual([]);
  });

  it("does not flag a file that only uses mainnetConfig()", () => {
    const file = path.join(tmpRoot, "contrib", "examples", "ok", "good.ts");
    writeFileSync(
      file,
      'import { mainnetConfig } from "../../../src/config";\n' +
        'const cfg = mainnetConfig({ rpcUrl: "https://rpc.example", walletWasmHash: "a".repeat(64) });\n' +
        "console.log(cfg);\n",
    );
    expect(checkContribUsage(tmpRoot)).toEqual([]);
  });

  it("does not flag a string literal that merely contains the word MAINNET", () => {
    const file = path.join(tmpRoot, "contrib", "examples", "ok", "banner.ts");
    writeFileSync(file, 'console.log("MAINNET PAYMENT -- real funds");\n');
    expect(checkContribUsage(tmpRoot)).toEqual([]);
  });

  it("flags a fenced ts code block in a docs page that imports bare MAINNET", () => {
    const file = path.join(tmpRoot, "website", "content", "docs", "example.md");
    writeFileSync(
      file,
      "# Example\n\n```ts\nimport { MAINNET } from \"vellar-sdk\";\nconsole.log(MAINNET);\n```\n",
    );
    const violations = checkDocsUsage(tmpRoot);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatch(/example\.md$/);
  });

  it("does not flag prose that merely mentions MAINNET outside a code fence", () => {
    const file = path.join(tmpRoot, "website", "content", "docs", "prose.md");
    writeFileSync(file, "# Example\n\n`MAINNET.walletWasmHash` is blank on purpose.\n");
    expect(checkDocsUsage(tmpRoot)).toEqual([]);
  });
});
