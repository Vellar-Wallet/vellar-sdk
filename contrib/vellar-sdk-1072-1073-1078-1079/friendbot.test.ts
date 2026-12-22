import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FriendbotError,
  FriendbotRateLimitedError,
  fundWithFriendbot,
  makeFriendbotCommand,
  setFriendbotFetch,
} from "./friendbot.js";

const ADDRESS = Keypair.random().publicKey();
const HASH = "a".repeat(64);

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function recordingFetch(res: Response | (() => Promise<Response>)) {
  const urls: string[] = [];
  const impl = vi.fn(async (url: string) => {
    urls.push(url);
    return typeof res === "function" ? res() : res;
  });
  return Object.assign(impl, { urls });
}

async function run(args: string[]) {
  let stdout = "";
  let stderr = "";
  let exitCode: number | undefined;
  vi.spyOn(console, "log").mockImplementation((m: unknown) => void (stdout += `${String(m)}\n`));
  vi.spyOn(console, "error").mockImplementation((m: unknown) => void (stderr += `${String(m)}\n`));
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    exitCode = code;
  }) as never);
  await makeFriendbotCommand().parseAsync(args, { from: "user" });
  return { stdout, stderr, exitCode };
}

afterEach(() => {
  setFriendbotFetch(undefined);
  vi.restoreAllMocks();
});

describe("fundWithFriendbot", () => {
  it("calls the documented endpoint with ?addr= and returns the funded address", async () => {
    const f = recordingFetch(json(200, { hash: HASH }));
    const result = await fundWithFriendbot(ADDRESS, { fetchImpl: f });
    expect(result).toEqual({ address: ADDRESS, hash: HASH });
    expect(f.urls).toEqual([`https://friendbot.stellar.org/?addr=${ADDRESS}`]);
  });

  it("treats a 2xx with an unreadable body as funded", async () => {
    const f = recordingFetch(new Response("ok", { status: 200 }));
    await expect(fundWithFriendbot(ADDRESS, { fetchImpl: f })).resolves.toEqual({ address: ADDRESS });
  });

  it("raises FriendbotRateLimitedError on 429, carrying Retry-After", async () => {
    const f = recordingFetch(json(429, { detail: "rate limit exceeded" }, { "retry-after": "30" }));
    const err = await fundWithFriendbot(ADDRESS, { fetchImpl: f }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FriendbotRateLimitedError);
    expect(err).toBeInstanceOf(FriendbotError);
    expect((err as FriendbotRateLimitedError).retryAfterSeconds).toBe(30);
    expect((err as FriendbotRateLimitedError).status).toBe(429);
    expect((err as Error).message).toMatch(/rate limit exceeded.*Retry after 30s/);
  });

  it("raises FriendbotRateLimitedError on 429 without Retry-After", async () => {
    const f = recordingFetch(new Response("", { status: 429 }));
    const err = (await fundWithFriendbot(ADDRESS, { fetchImpl: f }).catch((e: unknown) => e)) as FriendbotRateLimitedError;
    expect(err).toBeInstanceOf(FriendbotRateLimitedError);
    expect(err.retryAfterSeconds).toBeUndefined();
    expect(err.message).toMatch(/Wait before retrying/);
  });

  it("surfaces Friendbot's detail on other failures (e.g. an already-funded account)", async () => {
    const f = recordingFetch(json(400, { detail: "createAccountAlreadyExist" }));
    const err = (await fundWithFriendbot(ADDRESS, { fetchImpl: f }).catch((e: unknown) => e)) as FriendbotError;
    expect(err).toBeInstanceOf(FriendbotError);
    expect(err).not.toBeInstanceOf(FriendbotRateLimitedError);
    expect(err.status).toBe(400);
    expect(err.message).toBe("createAccountAlreadyExist");
  });

  it("falls back to a status message when the body has no detail", async () => {
    const f = recordingFetch(new Response("", { status: 503 }));
    await expect(fundWithFriendbot(ADDRESS, { fetchImpl: f })).rejects.toThrow("Friendbot request failed (503)");
  });

  it("wraps a network failure", async () => {
    const f = recordingFetch(() => Promise.reject(new Error("ECONNRESET")));
    await expect(fundWithFriendbot(ADDRESS, { fetchImpl: f })).rejects.toThrow(/could not reach Friendbot: ECONNRESET/);
  });

  it("refuses an invalid address without making a request", async () => {
    const f = recordingFetch(json(200, {}));
    await expect(fundWithFriendbot("GNOTANADDRESS", { fetchImpl: f })).rejects.toThrow(/not a valid Stellar account/);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("vellar friendbot", () => {
  it("is named 'friendbot' with an optional address argument", () => {
    const cmd = makeFriendbotCommand();
    expect(cmd.name()).toBe("friendbot");
    expect(cmd.registeredArguments).toHaveLength(1);
    expect(cmd.registeredArguments[0]!.required).toBe(false);
  });

  it("reports the funded address it was given", async () => {
    setFriendbotFetch(recordingFetch(json(200, { hash: HASH })));
    const { stdout, exitCode } = await run([ADDRESS]);
    expect(exitCode).toBeUndefined();
    expect(stdout).toContain(`Funded ${ADDRESS} on testnet.`);
    expect(stdout).toContain(HASH);
    expect(stdout).not.toMatch(/secret/);
  });

  it("generates a fresh keypair when no address is given and funds that address", async () => {
    const f = recordingFetch(json(200, { hash: HASH }));
    setFriendbotFetch(f);
    const { stdout } = await run(["--json"]);
    const out = JSON.parse(stdout) as { address: string; secret: string; generated: boolean; funded: boolean };
    expect(out.generated).toBe(true);
    expect(out.funded).toBe(true);
    expect(StrKey.isValidEd25519PublicKey(out.address)).toBe(true);
    expect(Keypair.fromSecret(out.secret).publicKey()).toBe(out.address);
    expect(f.urls[0]).toContain(`addr=${out.address}`);
  });

  it("refuses mainnet before making any request", async () => {
    const f = recordingFetch(json(200, {}));
    setFriendbotFetch(f);
    const { stderr, exitCode } = await run([ADDRESS, "--network", "mainnet"]);
    expect(exitCode).toBe(1);
    expect(stderr).toMatch(/only exists on testnet/);
    expect(f).not.toHaveBeenCalled();
  });

  it("defaults to testnet even when VELLAR_NETWORK is unset", () => {
    const prev = process.env.VELLAR_NETWORK;
    delete process.env.VELLAR_NETWORK;
    try {
      const opt = makeFriendbotCommand().options.find((o) => o.long === "--network");
      expect(opt?.defaultValue).toBe("testnet");
    } finally {
      if (prev !== undefined) process.env.VELLAR_NETWORK = prev;
    }
  });

  it("exits 1 with the rate-limit message on 429", async () => {
    setFriendbotFetch(recordingFetch(json(429, { detail: "rate limit exceeded" }, { "retry-after": "10" })));
    const { stderr, exitCode } = await run([ADDRESS]);
    expect(exitCode).toBe(1);
    expect(stderr).toMatch(/rate-limited.*Retry after 10s/);
  });
});
