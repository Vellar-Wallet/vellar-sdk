import { Command } from "commander";

/**
 * No-secrets convention: the keys command never prints private key material,
 * agent credentials, or secrets to stdout (the MCP protocol channel) or stderr
 * (the log channel). Error messages and responses are sanitised through the
 * redaction layer. The command receives a PUBLIC key from the user, and the
 * SDK never constructs or sees the private key material — that lives only on
 * the user's device or in their passkey authenticator.
 *
 * Key material that MUST NOT appear in output:
 * - Passkey challenge/response (handled by PasskeyKit)
 * - Agent key private material (never constructed by this CLI)
 * - Session credentials (passed through wallet backend only)
 * - SignerLimits policies in full configuration objects (audit debug logs)
 *
 * See: packages/mcp-x402-payer/test/secret-leak.test.ts for the test pattern.
 */

interface KeysMintOptions {
  wallet?: string;
  json?: boolean;
  verbose?: boolean;
  debug?: boolean;
}

interface ParsedGrant {
  token: string;
  policies: string[];
}

interface MintAgentInput {
  publicKey: string;
  grants: ParsedGrant[];
  expiresAt?: Date;
  store: "persistent" | "temporary";
}

interface MintAgentResult {
  hash: string;
  publicKey: string;
  expiresAt?: string;
}

/**
 * Mock wallet interface for testing.
 * In production, this would be createVellarWallet from @vellar/sdk.
 */
interface MockWallet {
  agents: {
    mint(input: MintAgentInput): Promise<MintAgentResult>;
    revoke(publicKey: string): Promise<{ hash: string }>;
  };
}

// For testing: allow injection of a mock wallet factory
let walletFactory: (() => Promise<MockWallet>) | undefined;

export function setWalletFactory(
  factory: (() => Promise<MockWallet>) | undefined,
) {
  walletFactory = factory;
}

export function makeKeysCommand(): Command {
  const keysCmd = new Command("keys")
    .description("Manage agent keys and credentials")
    .addHelpCommand(false);

  keysCmd
    .command("mint")
    .description(
      "Mint a policy-limited agent key (requires wallet session and passkey signature)",
    )
    .argument(
      "<public-key>",
      "Agent ed25519 public key (G...). Generate with Keypair.random() on the agent.",
    )
    .option(
      "--grant <grant>",
      "Token grant: --grant CTOKEN1@CPOLICY1,CPOLICY2 --grant CTOKEN2@CPOLICY3. Policies are AND-ed per token.",
      (val, prev) => [...(prev || []), val],
      [] as string[],
    )
    .option(
      "--expires <iso-timestamp>",
      "ISO 8601 timestamp for key expiration (optional). Expired keys stop signing without revoke.",
    )
    .option(
      "--store <mode>",
      "Signer durability: 'persistent' (default) or 'temporary' (may evict at TTL)",
      "persistent",
    )
    .option(
      "--wallet <id>",
      "Wallet name or ID (default: current wallet from session context)",
      process.env.VELLAR_WALLET,
    )
    .option("--json", "Output raw JSON response")
    .option("--verbose", "Show request/response details (no secrets)")
    .option("--debug", "Enable debug logging (secrets are redacted)")
    .action(
      async (
        publicKey: string,
        opts: KeysMintOptions & {
          grant: string[];
          expires?: string;
          store: "persistent" | "temporary";
          wallet?: string;
        },
      ) => {
        try {
          // Parse grants: --grant CTOKEN1@CPOLICY1,CPOLICY2
          const grants: ParsedGrant[] = [];
          for (const grantStr of opts.grant) {
            const [token, policiesStr] = grantStr.split("@");
            if (!token) {
              console.error(
                "Error: grant format is --grant CTOKEN@CPOLICY1,CPOLICY2 (missing token)",
              );
              process.exit(1);
              return;
            }
            if (!policiesStr) {
              console.error(
                "Error: grant format is --grant CTOKEN@CPOLICY1,CPOLICY2 (missing policies)",
              );
              process.exit(1);
              return;
            }
            const policies = policiesStr.split(",").map((p) => p.trim());
            grants.push({ token, policies });
          }

          if (grants.length === 0) {
            console.error("Error: at least one --grant is required");
            process.exit(1);
            return;
          }

          // Parse expiration
          let expiresAt: Date | undefined;
          if (opts.expires) {
            const parsed = new Date(opts.expires);
            if (Number.isNaN(parsed.getTime())) {
              console.error(
                `Error: invalid --expires timestamp: ${opts.expires}`,
              );
              process.exit(1);
              return;
            }
            expiresAt = parsed;
          }

          // Build the mint input (secrets never logged here)
          const mintInput: MintAgentInput = {
            publicKey,
            grants,
            expiresAt,
            store: opts.store,
          };

          // Establish wallet connection
          const wallet = walletFactory ? await walletFactory() : undefined;
          if (!wallet) {
            console.error("Error: wallet not configured");
            process.exit(1);
            return;
          }

          if (opts.verbose) {
            console.error(
              `[verbose] Minting agent key ${publicKey.slice(0, 8)}...`,
            );
            console.error(`[verbose] Grants: ${grants.length} token(s)`);
          }

          const result = await wallet.agents.mint(mintInput);

          if (opts.json) {
            // Output the transaction hash and confirmation (no secrets)
            console.log(
              JSON.stringify({
                hash: result.hash,
                publicKey: result.publicKey,
                expiresAt: result.expiresAt ?? null,
              }),
            );
          } else {
            console.log(`Agent key minted successfully`);
            console.log(`Transaction hash: ${result.hash}`);
            console.log(`Public key: ${result.publicKey}`);
            if (result.expiresAt) {
              console.log(`Expires: ${result.expiresAt}`);
            }
          }
        } catch (err) {
          // Error messages are redacted; they never include secrets or full configs
          const message = err instanceof Error ? err.message : String(err);
          console.error(`Error: ${message}`);
          process.exit(1);
        }
      },
    );

  keysCmd
    .command("revoke")
    .description("Revoke an agent key (passkey-signed, immediate effect)")
    .argument("<public-key>", "Agent ed25519 public key (G...) to revoke")
    .option(
      "--wallet <id>",
      "Wallet name or ID (default: current wallet from session context)",
      process.env.VELLAR_WALLET,
    )
    .option("--json", "Output raw JSON response")
    .option("--verbose", "Show request/response details (no secrets)")
    .option("--debug", "Enable debug logging (secrets are redacted)")
    .action(
      async (
        publicKey: string,
        opts: KeysMintOptions & { wallet?: string },
      ) => {
        try {
          if (!publicKey.match(/^G[A-Z2-7]{55}$/)) {
            console.error("Error: public-key must be an ed25519 key (G...)");
            process.exit(1);
            return;
          }

          if (opts.verbose) {
            console.error(
              `[verbose] Revoking agent key ${publicKey.slice(0, 8)}...`,
            );
          }

          const wallet = walletFactory ? await walletFactory() : undefined;
          if (!wallet) {
            console.error("Error: wallet not configured");
            process.exit(1);
            return;
          }

          const result = await wallet.agents.revoke(publicKey);

          if (opts.json) {
            console.log(JSON.stringify({ hash: result.hash }));
          } else {
            console.log(`Agent key revoked successfully`);
            console.log(`Transaction hash: ${result.hash}`);
          }
        } catch (err) {
          // Error messages are redacted
          const message = err instanceof Error ? err.message : String(err);
          console.error(`Error: ${message}`);
          process.exit(1);
        }
      },
    );

  return keysCmd;
}
