import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { Command } from "commander";

// `vellar friendbot [address]` — fund a testnet account through Friendbot.
//
// Wraps the documented call `curl "https://friendbot.stellar.org?addr=G..."`
// (website/content/docs/x402.md, linked from the Quickstart). Friendbot exists
// only on testnet, so the command refuses mainnet before any request is made.
//
// Error handling follows the funding helper in contrib/examples/faucet-helper:
// a non-2xx response becomes a named error carrying Friendbot's own `detail`.
// A 429 gets its own subclass so a caller can back off instead of retrying hot.

export const FRIENDBOT_URL = "https://friendbot.stellar.org";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export class FriendbotError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "FriendbotError";
  }
}

export class FriendbotRateLimitedError extends FriendbotError {
  constructor(
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message, 429);
    this.name = "FriendbotRateLimitedError";
  }
}

export class FriendbotNetworkError extends Error {
  constructor(network: string) {
    super(`Friendbot only exists on testnet; refusing to run against "${network}".`);
    this.name = "FriendbotNetworkError";
  }
}

export interface FundResult {
  address: string;
  /** The funding transaction hash, when Friendbot returned one. */
  hash?: string;
}

async function readDetail(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { detail?: string; error?: string; title?: string };
    return body.detail ?? body.error ?? body.title;
  } catch {
    return undefined;
  }
}

function parseRetryAfter(res: Response): number | undefined {
  const raw = res.headers.get("retry-after");
  if (raw === null || !/^\d+$/.test(raw.trim())) return undefined;
  return Number(raw.trim());
}

/** Fund `address` via Friendbot. Throws a FriendbotError on any failure. */
export async function fundWithFriendbot(
  address: string,
  opts: { fetchImpl?: FetchLike; baseUrl?: string } = {},
): Promise<FundResult> {
  if (!StrKey.isValidEd25519PublicKey(address)) {
    throw new FriendbotError(`"${address}" is not a valid Stellar account address (G...)`);
  }

  const url = new URL(opts.baseUrl ?? FRIENDBOT_URL);
  url.searchParams.set("addr", address);
  const doFetch = opts.fetchImpl ?? ((u, init) => fetch(u, init));

  let res: Response;
  try {
    res = await doFetch(url.toString());
  } catch (err) {
    throw new FriendbotError(
      `could not reach Friendbot: ${err instanceof Error ? err.message : "network request failed"}`,
    );
  }

  if (res.status === 429) {
    const retryAfterSeconds = parseRetryAfter(res);
    const detail = await readDetail(res);
    throw new FriendbotRateLimitedError(
      `Friendbot rate-limited this request${detail ? `: ${detail}` : ""}. ` +
        (retryAfterSeconds !== undefined
          ? `Retry after ${retryAfterSeconds}s.`
          : "Wait before retrying."),
      retryAfterSeconds,
    );
  }

  if (!res.ok) {
    const detail = await readDetail(res);
    throw new FriendbotError(detail ?? `Friendbot request failed (${res.status})`, res.status);
  }

  let hash: string | undefined;
  try {
    const data = (await res.json()) as { hash?: string; id?: string };
    hash = data.hash ?? data.id;
  } catch {
    // A 2xx is success per Friendbot behaviour even if the body is unreadable.
  }
  return hash !== undefined ? { address, hash } : { address };
}

let fetchImpl: FetchLike | undefined;

/** For testing: inject a fetch implementation. Pass undefined to restore. */
export function setFriendbotFetch(fn: FetchLike | undefined): void {
  fetchImpl = fn;
}

interface FriendbotOptions {
  network: string;
  friendbotUrl?: string;
  json?: boolean;
}

export function makeFriendbotCommand(): Command {
  return new Command("friendbot")
    .description("Fund a testnet account via Friendbot (generates a fresh keypair if no address is given)")
    .argument("[address]", "Account to fund (G...). Omit to generate a fresh testnet keypair")
    .option("--network <network>", "Network: testnet only", process.env.VELLAR_NETWORK ?? "testnet")
    .option("--friendbot-url <url>", "Friendbot base URL", FRIENDBOT_URL)
    .option("--json", "Output raw JSON")
    .action(async (address: string | undefined, opts: FriendbotOptions) => {
      try {
        if (opts.network !== "testnet") {
          throw new FriendbotNetworkError(opts.network);
        }

        const generated = address === undefined ? Keypair.random() : undefined;
        const target = address ?? generated!.publicKey();

        const result = await fundWithFriendbot(target, {
          ...(fetchImpl ? { fetchImpl } : {}),
          ...(opts.friendbotUrl ? { baseUrl: opts.friendbotUrl } : {}),
        });

        if (opts.json) {
          console.log(
            JSON.stringify(
              {
                address: result.address,
                network: "testnet",
                funded: true,
                generated: generated !== undefined,
                ...(result.hash ? { hash: result.hash } : {}),
                ...(generated ? { secret: generated.secret() } : {}),
              },
              null,
              2,
            ),
          );
          return;
        }

        console.log(`Funded ${result.address} on testnet.`);
        if (result.hash) console.log(`  transaction: ${result.hash}`);
        if (generated) {
          // Shown once because the key was created here and exists nowhere else.
          // Testnet only: never reuse this key on mainnet.
          console.log(`  secret:      ${generated.secret()}`);
          console.log("  This keypair was generated for testnet. Store the secret now; it is not saved.");
        }
      } catch (err) {
        console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
      }
    });
}
