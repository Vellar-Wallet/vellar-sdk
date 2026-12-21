// Issue #1022: the "balances or rpc" decision guide must stay true to the SDK.
//
// The page lives in proposed/ (external PRs may not touch website/, see
// CONTRIBUTING.md rule 3). These tests read it from there and check every claim
// that can drift: each function the guide names is really exported from the
// subpath the guide names, the required use cases are all mapped, the numbers
// match the SDK constants, and the cross-link and registry entry exist in the
// proposed website patch.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as balances from "vellar-sdk/balances";
import * as rpcSubpath from "vellar-sdk/rpc";
import { EXPERIMENTAL_EXPORTS, STABLE_V1_EXPORTS } from "../../src/export-surface";
import { BALANCES_BUNDLE_CEILING_BYTES } from "./balances-bundle";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const guide = readFileSync(path.join(HERE, "proposed", "choosing-balances-or-rpc.md"), "utf8");
const websitePatch = readFileSync(path.join(HERE, "proposed", "website-docs.patch"), "utf8");

const SUBPATHS: Record<string, Record<string, unknown>> = {
  "vellar-sdk/balances": balances,
  "vellar-sdk/rpc": rpcSubpath,
};

interface GuideRow {
  useCase: string;
  subpath: string;
  fn: string;
}

/** Rows of the "Decision guide" table: `| use case | `subpath` | `function` |`. */
function parseDecisionTable(): GuideRow[] {
  const section = /## Decision guide\n([\s\S]*?)\n## /.exec(guide)?.[1];
  if (section === undefined) throw new Error("guide has no 'Decision guide' section");
  const rows: GuideRow[] = [];
  for (const line of section.split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim());
    const subpath = /^`(vellar-sdk\/[a-z0-9-]+)`$/.exec(cells[2] ?? "")?.[1];
    const fn = /^`([A-Za-z0-9_]+)`$/.exec(cells[3] ?? "")?.[1];
    if (subpath !== undefined && fn !== undefined) {
      rows.push({ useCase: cells[1] ?? "", subpath, fn });
    }
  }
  return rows;
}

const rows = parseDecisionTable();

describe("balances-or-rpc decision guide (#1022)", () => {
  describe("maps each use case to a real subpath and a real function", () => {
    it("has a populated decision table", () => {
      expect(rows.length).toBeGreaterThanOrEqual(6);
    });

    for (const row of rows) {
      it(`"${row.useCase}" -> ${row.fn} from ${row.subpath}`, () => {
        const mod = SUBPATHS[row.subpath];
        expect(mod, `guide names unknown subpath ${row.subpath}`).toBeDefined();
        expect(typeof mod?.[row.fn], `${row.subpath} does not export a function named ${row.fn}`).toBe("function");
      });
    }

    it("does not map one function to two different subpaths", () => {
      const seen = new Map<string, string>();
      for (const row of rows) {
        const previous = seen.get(row.fn);
        if (previous !== undefined) expect(previous).toBe(row.subpath);
        seen.set(row.fn, row.subpath);
      }
    });
  });

  describe("covers the use cases the issue requires", () => {
    const find = (pattern: RegExp) => rows.find((row) => pattern.test(row.useCase));

    it("display a formatted balance already fetched elsewhere -> balances / formatTokenAmount", () => {
      expect(find(/already fetched/i)).toMatchObject({ subpath: "vellar-sdk/balances", fn: "formatTokenAmount" });
    });

    it("fetch a live balance from RPC -> rpc / createRpcBalanceReader", () => {
      expect(find(/live balance/i)).toMatchObject({ subpath: "vellar-sdk/rpc", fn: "createRpcBalanceReader" });
    });

    it("build a custom aggregation service -> balances / createBalanceService", () => {
      expect(find(/custom aggregation/i)).toMatchObject({ subpath: "vellar-sdk/balances", fn: "createBalanceService" });
    });

    it("has a section for each of those use cases", () => {
      for (const heading of [
        "## Display a balance you already have",
        "## Fetch a live balance from RPC",
        "## Build a custom aggregation service",
      ]) {
        expect(guide, `missing heading ${heading}`).toContain(heading);
      }
    });
  });

  describe("snippets import only things that exist", () => {
    const fences = [...guide.matchAll(/```ts\n([\s\S]*?)```/g)].map((match) => match[1] as string);

    it("has code snippets", () => {
      expect(fences.length).toBeGreaterThanOrEqual(4);
    });

    it("every value import resolves on the subpath it is imported from", () => {
      let checked = 0;
      for (const fence of fences) {
        for (const match of fence.matchAll(/^import \{([^}]*)\} from "(vellar-sdk\/[a-z0-9-]+)";/gm)) {
          const mod = SUBPATHS[match[2] as string];
          expect(mod, `snippet imports from unknown subpath ${match[2]}`).toBeDefined();
          for (const name of (match[1] as string).split(",").map((n) => n.trim()).filter(Boolean)) {
            if (name.startsWith("type ")) continue;
            expect(mod, `${match[2]} does not export ${name}`).toHaveProperty(name);
            checked += 1;
          }
        }
      }
      expect(checked).toBeGreaterThanOrEqual(4);
    });
  });

  describe("claims about the subpath split are true", () => {
    const balancesFns = rows.filter((r) => r.subpath === "vellar-sdk/balances").map((r) => r.fn);
    const rpcFns = rows.filter((r) => r.subpath === "vellar-sdk/rpc").map((r) => r.fn);

    it("rpc functions are not exported from balances (the split is unambiguous)", () => {
      for (const fn of rpcFns) expect(balances).not.toHaveProperty(fn);
    });

    it("balances functions are not exported from rpc", () => {
      for (const fn of balancesFns) expect(rpcSubpath).not.toHaveProperty(fn);
    });

    it("the root re-exports the balances functions but not the rpc reader", () => {
      const root = new Set<string>([...STABLE_V1_EXPORTS, ...EXPERIMENTAL_EXPORTS]);
      expect(root.has("formatTokenAmount")).toBe(true);
      expect(root.has("createBalanceService")).toBe(true);
      expect(root.has("createRpcBalanceReader")).toBe(false);
      expect(guide).toMatch(/`formatTokenAmount` and\s+`createBalanceService` are re-exported there/);
      expect(guide).toMatch(/The RPC reader is not/);
    });

    it("states the real maximum batch size", () => {
      expect(guide).toContain(`\`MAX_BATCH_BALANCE_SIZE\` (${balances.MAX_BATCH_BALANCE_SIZE})`);
    });

    it("the documented reader really takes the options the snippet passes", () => {
      expect(rpcSubpath.nativeToken("Test SDF Network ; September 2015")).toMatchObject({ symbol: "XLM", decimals: 7 });
      expect(() =>
        rpcSubpath.createRpcBalanceReader({
          rpcUrl: "https://soroban-testnet.stellar.org",
          networkPassphrase: "Test SDF Network ; September 2015",
        }),
      ).not.toThrow();
    });
  });

  describe("integration with the docs site (proposed/website-docs.patch)", () => {
    it("cross-links the guide from advanced.md", () => {
      expect(websitePatch).toContain("+[Balances or RPC: which subpath to import](/docs/reference/choosing-balances-or-rpc)");
    });

    it("registers the page so it appears in the sidebar and llms index", () => {
      expect(websitePatch).toContain('{ slug: "reference/choosing-balances-or-rpc"');
    });

    it("adds the page to the doc-snippet typecheck", () => {
      expect(websitePatch).toContain('+  "website/content/docs/reference/choosing-balances-or-rpc.md",');
    });

    it("the page ships the same content as proposed/choosing-balances-or-rpc.md", () => {
      const added = websitePatch
        .split("\n")
        .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
        .map((line) => line.slice(1));
      for (const line of guide.split("\n").filter((l) => l.trim().length > 0)) {
        expect(added, `patch is missing guide line: ${line}`).toContain(line);
      }
    });

    it("documents the same bundle ceiling the #1018 test enforces", () => {
      expect(websitePatch).toContain(`**${BALANCES_BUNDLE_CEILING_BYTES.toLocaleString("en-US")} bytes**`);
    });

    it("links back to the subpath-exports section it points readers to", () => {
      expect(guide).toContain("(/docs/advanced#subpath-exports)");
      expect(readFileSync(path.join(HERE, "..", "..", "website/content/docs/advanced.md"), "utf8")).toContain("## Subpath exports");
    });
  });
});
