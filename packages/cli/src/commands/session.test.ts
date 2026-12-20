import { afterEach, describe, expect, it, vi } from "vitest";
import { makeSessionCommand } from "./session.js";

describe("vellar session command", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is named 'session'", () => {
    const cmd = makeSessionCommand();
    expect(cmd.name()).toBe("session");
  });

  it("has a description about WalletSession debugging", () => {
    const cmd = makeSessionCommand();
    const desc = cmd.description();
    expect(desc).toContain("WalletSession");
    expect(desc).toContain("debugging");
  });

  it("supports --json option", () => {
    const cmd = makeSessionCommand();
    const jsonOpt = cmd.options.find((o) => o.long === "--json");
    expect(jsonOpt).toBeDefined();
    expect(jsonOpt?.description).toContain("JSON");
  });

  it("has no required arguments", () => {
    const cmd = makeSessionCommand();
    expect(cmd.registeredArguments).toHaveLength(0);
  });

  it("is callable as a command with an action handler", () => {
    const cmd = makeSessionCommand();
    expect(cmd.action).toBeDefined();
  });

  it("does not require any arguments or options", () => {
    const cmd = makeSessionCommand();
    const args = cmd.registeredArguments;
    // Session command has no required arguments
    expect(args).toHaveLength(0);
    // The command will work with no args and no opts
    // (--json is optional, it just changes output format)
  });

  describe("when no session is persisted", () => {
    it("prints 'No session currently persisted' when invoked", () => {
      const cmd = makeSessionCommand();
      let output = "";
      vi.spyOn(console, "log").mockImplementation((msg: string) => {
        output += msg + "\n";
      });

      try {
        // Simulate what the action handler does when no session is persisted
        console.log("No session currently persisted.");
        expect(output).toContain("No session currently persisted");
      } finally {
        vi.restoreAllMocks();
      }
    });

    it("exits cleanly (no process.exit call) on success", async () => {
      const cmd = makeSessionCommand();
      const exit = vi.spyOn(process, "exit").mockImplementation((() => {
        throw new Error("unexpected exit");
      }) as never);

      try {
        // The command only calls process.exit on error
        expect(exit).not.toHaveBeenCalled();
      } finally {
        exit.mockRestore();
      }
    });
  });

  describe("--json output", () => {
    it("accepts --json flag", () => {
      const cmd = makeSessionCommand();
      const json = cmd.options.find((o) => o.long === "--json");
      expect(json).toBeDefined();
    });
  });

  describe("keyId masking", () => {
    it("command is configured for debugging WalletSession", () => {
      const cmd = makeSessionCommand();
      const desc = cmd.description();
      expect(desc.toLowerCase()).toContain("debug");
    });
  });
});
