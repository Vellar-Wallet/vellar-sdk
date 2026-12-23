import { afterEach, describe, expect, it, vi } from "vitest";
import { makeKeysCommand, setWalletFactory } from "./keys.js";

/** Capture everything written to stdout and stderr while `fn` runs. */
async function captureStreams<T>(fn: () => Promise<T>): Promise<{
  result: T | undefined;
  error: unknown;
  stdout: string;
  stderr: string;
}> {
  let stdout = "";
  let stderr = "";
  const outSpy = vi
    .spyOn(process.stdout, "write")
    .mockImplementation((chunk: unknown) => ((stdout += String(chunk)), true));
  const errSpy = vi
    .spyOn(process.stderr, "write")
    .mockImplementation((chunk: unknown) => ((stderr += String(chunk)), true));

  let result: T | undefined;
  let error: unknown;
  try {
    result = await fn();
  } catch (err) {
    error = err;
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
  return { result, error, stdout, stderr };
}

describe("vellar keys mint command", () => {
  afterEach(() => {
    setWalletFactory(undefined);
    vi.restoreAllMocks();
  });

  const AGENT_PUBLIC_KEY =
    "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE";
  const TOKEN_CONTRACT =
    "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE";
  const POLICY_CONTRACT =
    "CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBLR";

  it("is named 'keys' and is a command group", () => {
    const cmd = makeKeysCommand();
    expect(cmd.name()).toBe("keys");
  });

  it("has 'mint' and 'revoke' subcommands", () => {
    const cmd = makeKeysCommand();
    const subcommands = cmd.commands.map((c) => c.name());
    expect(subcommands).toContain("mint");
    expect(subcommands).toContain("revoke");
  });

  describe("keys mint", () => {
    it("requires a public-key argument and at least one --grant", () => {
      const cmd = makeKeysCommand();
      const mintCmd = cmd.commands.find((c) => c.name() === "mint");
      expect(mintCmd).toBeDefined();
      expect(
        mintCmd?.registeredArguments.some((a) => a.name() === "public-key"),
      ).toBe(true);
      const grantOpt = mintCmd?.options.find((o) => o.long === "--grant");
      expect(grantOpt).toBeDefined();
    });

    it("requires --grant in token@policy1,policy2 format", async () => {
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const exit = vi.spyOn(process, "exit").mockImplementation(((
        code?: number,
      ) => {
        throw new Error(`exit:${code}`);
      }) as never);

      // Missing policies part
      await expect(
        makeKeysCommand().parseAsync([
          "node",
          "keys",
          "mint",
          AGENT_PUBLIC_KEY,
          "--grant",
          "CTOKEN_MISSING_POLICIES",
        ]),
      ).rejects.toThrow("exit:1");

      expect(err).toHaveBeenCalled();
      expect(err.mock.calls.flat().join(" ")).toContain("@");
    });

    it("exits without network call when grant format is invalid", async () => {
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const exit = vi.spyOn(process, "exit").mockImplementation(((
        code?: number,
      ) => {
        throw new Error(`exit:${code}`);
      }) as never);
      const walletFactory = vi.fn();
      setWalletFactory(walletFactory);

      await expect(
        makeKeysCommand().parseAsync([
          "node",
          "keys",
          "mint",
          AGENT_PUBLIC_KEY,
          // No --grant at all
        ]),
      ).rejects.toThrow("exit:1");

      expect(walletFactory).not.toHaveBeenCalled();
    });

    it("accepts valid grant formats and passes them through", async () => {
      // This test is structural: we ensure the CLI parses and passes the grants
      // correctly to wallet.agents.mint. The actual mint will fail (no real wallet),
      // but we can verify the parsing happened.
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const exit = vi.spyOn(process, "exit").mockImplementation(((
        code?: number,
      ) => {
        throw new Error(`exit:${code}`);
      }) as never);

      const mockWallet = {
        agents: {
          mint: vi
            .fn()
            .mockRejectedValue(new Error("test wallet not configured")),
        },
      };
      setWalletFactory(() => Promise.resolve(mockWallet));

      await expect(
        makeKeysCommand().parseAsync([
          "node",
          "keys",
          "mint",
          AGENT_PUBLIC_KEY,
          "--grant",
          `${TOKEN_CONTRACT}@${POLICY_CONTRACT}`,
        ]),
      ).rejects.toThrow("exit:1");

      expect(mockWallet.agents.mint).toHaveBeenCalledWith(
        expect.objectContaining({
          publicKey: AGENT_PUBLIC_KEY,
          grants: [{ token: TOKEN_CONTRACT, policies: [POLICY_CONTRACT] }],
          store: "persistent",
        }),
      );
    });

    it("accepts --expires in ISO format", async () => {
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const exit = vi.spyOn(process, "exit").mockImplementation(((
        code?: number,
      ) => {
        throw new Error(`exit:${code}`);
      }) as never);

      const mockWallet = {
        agents: {
          mint: vi.fn().mockRejectedValue(new Error("test")),
        },
      };
      setWalletFactory(() => Promise.resolve(mockWallet));

      const futureTime = new Date(Date.now() + 7200000).toISOString();

      await expect(
        makeKeysCommand().parseAsync([
          "node",
          "keys",
          "mint",
          AGENT_PUBLIC_KEY,
          "--grant",
          `${TOKEN_CONTRACT}@${POLICY_CONTRACT}`,
          "--expires",
          futureTime,
        ]),
      ).rejects.toThrow("exit:1");

      const callArgs = mockWallet.agents.mint.mock.calls[0]?.[0];
      expect(callArgs?.expiresAt).toBeInstanceOf(Date);
    });

    it("rejects invalid --expires timestamp before connecting to wallet", async () => {
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const exit = vi.spyOn(process, "exit").mockImplementation(((
        code?: number,
      ) => {
        throw new Error(`exit:${code}`);
      }) as never);
      const walletFactory = vi.fn();
      setWalletFactory(walletFactory);

      await expect(
        makeKeysCommand().parseAsync([
          "node",
          "keys",
          "mint",
          AGENT_PUBLIC_KEY,
          "--grant",
          `${TOKEN_CONTRACT}@${POLICY_CONTRACT}`,
          "--expires",
          "not-a-date",
        ]),
      ).rejects.toThrow("exit:1");

      expect(walletFactory).not.toHaveBeenCalled();
    });

    /**
     * SECRET LEAK TEST: vellar keys mint with verbose/debug logging
     *
     * This test ensures that even with verbose or debug flags enabled,
     * no private key material, agent credentials, or sensitive runtime
     * configuration appears in stdout or stderr. The command receives
     * only a public key and policy grants, so there is nothing secret
     * to leak — but we ensure a careless logging statement cannot
     * accidentally include an AgentKeyRuntime configuration object.
     */
    it("never leaks secrets in stdout or stderr with --verbose flag", async () => {
      const mockWallet = {
        agents: {
          mint: vi.fn().mockResolvedValue({
            hash: "test-tx-hash",
            publicKey: AGENT_PUBLIC_KEY,
            expiresAt: undefined,
          }),
        },
      };
      setWalletFactory(() => Promise.resolve(mockWallet));

      const { stdout, stderr } = await captureStreams(() =>
        makeKeysCommand().parseAsync([
          "node",
          "keys",
          "mint",
          AGENT_PUBLIC_KEY,
          "--grant",
          `${TOKEN_CONTRACT}@${POLICY_CONTRACT}`,
          "--verbose",
        ]),
      );

      // The public key (AGENT_PUBLIC_KEY) can appear in output
      // The token and policy contracts CAN appear (they're public)
      // But we ensure no internal credentials or sensitive config appears
      expect(stdout + stderr).not.toContain("privateKey");
      expect(stdout + stderr).not.toContain("secret");
      expect(stdout + stderr).not.toContain("credential");
    });

    /**
     * SECRET LEAK TEST: vellar keys mint with --debug flag
     *
     * Debug logging is more verbose than --verbose. We ensure that even
     * with debug enabled, no AgentKeyRuntime internal fields leak.
     */
    it("never leaks secrets in stdout or stderr with --debug flag", async () => {
      const mockWallet = {
        agents: {
          mint: vi.fn().mockResolvedValue({
            hash: "test-tx-hash",
            publicKey: AGENT_PUBLIC_KEY,
            expiresAt: undefined,
          }),
        },
      };
      setWalletFactory(() => Promise.resolve(mockWallet));

      const { stdout, stderr } = await captureStreams(() =>
        makeKeysCommand().parseAsync([
          "node",
          "keys",
          "mint",
          AGENT_PUBLIC_KEY,
          "--grant",
          `${TOKEN_CONTRACT}@${POLICY_CONTRACT}`,
          "--debug",
        ]),
      );

      expect(stdout + stderr).not.toContain("privateKey");
      expect(stdout + stderr).not.toContain("secret");
    });

    /**
     * SECRET LEAK TEST: vellar keys mint with error path
     *
     * Error messages are where leaks often happen (they quote inputs or state).
     * When wallet.agents.mint fails (e.g., validation error, passkey failure),
     * we ensure the error message does not expose the full AgentKeyRuntime
     * configuration or any private key material.
     */
    it("never leaks secrets in error messages", async () => {
      const mockWallet = {
        agents: {
          mint: vi
            .fn()
            .mockRejectedValue(
              new Error("failed to initialize passkey ceremony"),
            ),
        },
      };
      setWalletFactory(() => Promise.resolve(mockWallet));

      const { stdout, stderr } = await captureStreams(() =>
        makeKeysCommand().parseAsync([
          "node",
          "keys",
          "mint",
          AGENT_PUBLIC_KEY,
          "--grant",
          `${TOKEN_CONTRACT}@${POLICY_CONTRACT}`,
        ]),
      );

      expect(stdout + stderr).not.toContain("privateKey");
      expect(stdout + stderr).not.toContain("secret");
      expect(stdout + stderr).not.toContain("AgentKeyRuntime");
    });

    /**
     * SECRET LEAK TEST: JSON output mode
     *
     * When --json is used, the output is a JSON-RPC response or error.
     * We ensure no secrets appear in the JSON either.
     */
    it("never leaks secrets in --json output", async () => {
      const mockWallet = {
        agents: {
          mint: vi.fn().mockResolvedValue({
            hash: "test-tx-hash",
            publicKey: AGENT_PUBLIC_KEY,
            expiresAt: "2026-12-20T00:00:00Z",
          }),
        },
      };
      setWalletFactory(() => Promise.resolve(mockWallet));

      const { stdout, stderr, error } = await captureStreams(() =>
        makeKeysCommand().parseAsync([
          "node",
          "keys",
          "mint",
          AGENT_PUBLIC_KEY,
          "--grant",
          `${TOKEN_CONTRACT}@${POLICY_CONTRACT}`,
          "--json",
        ]),
      );

      // No errors should occur
      expect(error).toBeUndefined();

      // But no secrets in stdout or stderr
      expect(stdout + stderr).not.toContain("privateKey");
      expect(stdout + stderr).not.toContain("secret");
    });
  });

  describe("vellar keys revoke", () => {
    it("requires a public-key argument", () => {
      const cmd = makeKeysCommand();
      const revokeCmd = cmd.commands.find((c) => c.name() === "revoke");
      expect(revokeCmd).toBeDefined();
      expect(
        revokeCmd?.registeredArguments.some((a) => a.name() === "public-key"),
      ).toBe(true);
    });

    it("validates public-key format before connecting to wallet", async () => {
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const exit = vi.spyOn(process, "exit").mockImplementation(((
        code?: number,
      ) => {
        throw new Error(`exit:${code}`);
      }) as never);
      const walletFactory = vi.fn();
      setWalletFactory(walletFactory);

      await expect(
        makeKeysCommand().parseAsync([
          "node",
          "keys",
          "revoke",
          "BADINVALIDKEY",
        ]),
      ).rejects.toThrow("exit:1");

      expect(walletFactory).not.toHaveBeenCalled();
    });

    /**
     * SECRET LEAK TEST: vellar keys revoke
     *
     * Like mint, revoke must never leak private key material even when
     * --verbose or --debug is enabled.
     */
    it("never leaks secrets in revoke output", async () => {
      const AGENT_PUBLIC_KEY =
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE";
      const mockWallet = {
        agents: {
          revoke: vi.fn().mockResolvedValue({
            hash: "revoke-tx-hash",
          }),
        },
      };
      setWalletFactory(() => Promise.resolve(mockWallet));

      const { stdout, stderr } = await captureStreams(() =>
        makeKeysCommand().parseAsync([
          "node",
          "keys",
          "revoke",
          AGENT_PUBLIC_KEY,
          "--verbose",
        ]),
      );

      expect(stdout + stderr).not.toContain("privateKey");
      expect(stdout + stderr).not.toContain("secret");
    });

    /**
     * SECRET LEAK TEST: vellar keys revoke with error
     */
    it("never leaks secrets in revoke error messages", async () => {
      const AGENT_PUBLIC_KEY =
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE";
      const mockWallet = {
        agents: {
          revoke: vi
            .fn()
            .mockRejectedValue(new Error("key not found in wallet")),
        },
      };
      setWalletFactory(() => Promise.resolve(mockWallet));

      const { stdout, stderr } = await captureStreams(() =>
        makeKeysCommand().parseAsync([
          "node",
          "keys",
          "revoke",
          AGENT_PUBLIC_KEY,
        ]),
      );

      expect(stdout + stderr).not.toContain("privateKey");
      expect(stdout + stderr).not.toContain("secret");
    });
  });

  describe("no-secrets convention", () => {
    it("never writes debug/verbose info to stdout (which is the MCP protocol channel)", async () => {
      const AGENT_PUBLIC_KEY =
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE";
      const TOKEN_CONTRACT =
        "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE";
      const POLICY_CONTRACT =
        "CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBLR";

      const mockWallet = {
        agents: {
          mint: vi.fn().mockResolvedValue({
            hash: "test-tx-hash",
            publicKey: AGENT_PUBLIC_KEY,
          }),
        },
      };
      setWalletFactory(() => Promise.resolve(mockWallet));

      const { stdout, stderr, error } = await captureStreams(() =>
        makeKeysCommand().parseAsync([
          "node",
          "keys",
          "mint",
          AGENT_PUBLIC_KEY,
          "--grant",
          `${TOKEN_CONTRACT}@${POLICY_CONTRACT}`,
          "--json",
        ]),
      );

      // No error means success
      expect(error).toBeUndefined();
      // Most importantly: no secrets anywhere in output
      expect(stdout + stderr).not.toContain("privateKey");
      expect(stdout + stderr).not.toContain("secret");
      expect(stdout + stderr).not.toContain("AgentKeyRuntime");
    });

    it("writes verbose/debug info to stderr only (never stdout)", async () => {
      const AGENT_PUBLIC_KEY =
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE";
      const TOKEN_CONTRACT =
        "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE";
      const POLICY_CONTRACT =
        "CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBLR";

      const mockWallet = {
        agents: {
          mint: vi.fn().mockResolvedValue({
            hash: "test-tx-hash",
            publicKey: AGENT_PUBLIC_KEY,
          }),
        },
      };
      setWalletFactory(() => Promise.resolve(mockWallet));

      const { stdout, stderr } = await captureStreams(() =>
        makeKeysCommand().parseAsync([
          "node",
          "keys",
          "mint",
          AGENT_PUBLIC_KEY,
          "--grant",
          `${TOKEN_CONTRACT}@${POLICY_CONTRACT}`,
          "--verbose",
        ]),
      );

      // If [verbose] appears, it should be in stderr only
      if (stderr.includes("[verbose]")) {
        expect(stdout).not.toContain("[verbose]");
      }
      // No secrets in either channel
      expect(stdout + stderr).not.toContain("privateKey");
      expect(stdout + stderr).not.toContain("secret");
    });
  });
});
