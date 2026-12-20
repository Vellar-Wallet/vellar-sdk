import { Command } from "commander";
import type { WalletSession } from "vellar-sdk";
import { isWalletSession } from "vellar-sdk";

/**
 * Mask a keyId (passkey credential id) for safe terminal display.
 * Shows first 8 and last 4 characters with ellipsis in between.
 * Example: "AQID...oKw" for a full base64url-encoded credential id.
 */
function maskKeyId(keyId: string): string {
  if (keyId.length <= 12) {
    return keyId;
  }
  return `${keyId.slice(0, 8)}...${keyId.slice(-4)}`;
}

/**
 * Load the persisted session from localStorage (web context).
 * In a CLI context, we need to read from a file.
 * For now, returns null to match the "no session persisted" case.
 * Future: wire in a file-based storage adapter or environment variable passthrough.
 */
function loadPersistedSession(): WalletSession | null {
  // CLI has no localStorage, so persisted session must come from:
  // 1. Environment variable (user exports VELLAR_SESSION or similar)
  // 2. ~/.vellar/session.json (file-based storage)
  // 3. SDK integration via MCP connector (future)
  //
  // For MVP: return null (no session persisted in CLI context yet).
  // The command still works: it reports the absence clearly.
  return null;
}

export function makeSessionCommand(): Command {
  return new Command("session")
    .description(
      "Print the current persisted WalletSession fields for debugging",
    )
    .option("--json", "Output raw JSON")
    .action(async (opts: { json?: boolean }) => {
      try {
        const session = loadPersistedSession();

        if (session === null) {
          console.log("No session currently persisted.");
          return;
        }

        if (!isWalletSession(session)) {
          console.error("Error: persisted session is malformed or corrupted");
          process.exit(1);
          return;
        }

        if (opts.json) {
          // JSON output includes the full keyId (it is public data)
          console.log(JSON.stringify(session, null, 2));
          return;
        }

        // Human-readable output with masked keyId
        console.log("Current WalletSession:");
        console.log(`  accountId:      ${session.accountId}`);
        console.log(`  network:        ${session.network}`);
        console.log(`  connected:      ${session.connected}`);
        console.log(`  authMethod:     ${session.authMethod}`);
        console.log(`  createdAt:      ${session.createdAt}`);
        console.log(`  lastActiveAt:   ${session.lastActiveAt}`);

        if (session.serverSessionId !== undefined) {
          console.log(`  serverSessionId: ${session.serverSessionId}`);
        }

        if (session.keyId !== undefined) {
          console.log(`  keyId:          ${maskKeyId(session.keyId)} (masked)`);
        }
      } catch (err) {
        console.error(
          `Error: ${err instanceof Error ? err.message : String(err)}`,
        );
        process.exit(1);
      }
    });
}
