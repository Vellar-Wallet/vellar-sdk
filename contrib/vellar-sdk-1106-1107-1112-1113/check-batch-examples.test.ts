import { describe, expect, it, vi, beforeEach } from "vitest";

const readdirSync = vi.fn();
const statSync = vi.fn();
const execFileSync = vi.fn();

vi.mock("node:fs", () => ({ readdirSync: (...a: unknown[]) => readdirSync(...a), statSync: (...a: unknown[]) => statSync(...a) }));
vi.mock("node:child_process", () => ({ execFileSync: (...a: unknown[]) => execFileSync(...a) }));

const {
  discoverBatchFolders,
  exampleFilesIn,
  typecheckFile,
  runFolderTests,
} = await import("./check-batch-examples.mjs");

beforeEach(() => {
  readdirSync.mockReset();
  statSync.mockReset();
  execFileSync.mockReset();
});

describe("discoverBatchFolders (#1106)", () => {
  it("matches a single-issue-number batch folder name", () => {
    readdirSync.mockReturnValue(["vellar-sdk-1100-1101-1102-1103"]);
    statSync.mockReturnValue({ isDirectory: () => true });

    expect(discoverBatchFolders("/fake/contrib")).toHaveLength(1);
  });

  it("ignores folders outside the #1100-#1124 batch naming convention", () => {
    readdirSync.mockReturnValue(["examples", "vellar-sdk-857-858-872", "issue-651-654"]);
    statSync.mockReturnValue({ isDirectory: () => true });

    expect(discoverBatchFolders("/fake/contrib")).toHaveLength(0);
  });

  it("ignores a matching name that is actually a file, not a directory", () => {
    readdirSync.mockReturnValue(["vellar-sdk-1100-1101-1102-1103"]);
    statSync.mockReturnValue({ isDirectory: () => false });

    expect(discoverBatchFolders("/fake/contrib")).toHaveLength(0);
  });

  it("returns an empty list when the contrib directory can't be read", () => {
    readdirSync.mockImplementation(() => {
      throw new Error("ENOENT");
    });

    expect(discoverBatchFolders("/does/not/exist")).toEqual([]);
  });
});

describe("exampleFilesIn (#1106)", () => {
  it("includes .ts files and excludes .test.ts files", () => {
    readdirSync.mockReturnValue(["example.ts", "example.test.ts", "README.md"]);

    const files = exampleFilesIn("/fake/folder");

    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/example\.ts$/);
  });
});

describe("typecheckFile (#1106)", () => {
  it("reports success when tsc exits cleanly", () => {
    execFileSync.mockReturnValue(Buffer.from(""));

    expect(typecheckFile("/fake/example.ts")).toEqual({ success: true });
  });

  it("reports the compiler's error output on failure", () => {
    const err = Object.assign(new Error("tsc failed"), { stdout: "TS2345: bad types" });
    execFileSync.mockImplementation(() => {
      throw err;
    });

    const result = typecheckFile("/fake/example.ts");

    expect(result.success).toBe(false);
    expect(result.error).toContain("TS2345");
  });
});

describe("runFolderTests (#1106)", () => {
  it("reports success when vitest exits cleanly", () => {
    execFileSync.mockReturnValue(Buffer.from(""));

    expect(runFolderTests("/fake/root/contrib/vellar-sdk-1100-1101")).toEqual({ success: true });
  });

  it("reports failure when vitest exits non-zero", () => {
    const err = Object.assign(new Error("tests failed"), { stdout: "1 test failed" });
    execFileSync.mockImplementation(() => {
      throw err;
    });

    const result = runFolderTests("/fake/root/contrib/vellar-sdk-1100-1101");

    expect(result.success).toBe(false);
    expect(result.error).toContain("1 test failed");
  });
});
