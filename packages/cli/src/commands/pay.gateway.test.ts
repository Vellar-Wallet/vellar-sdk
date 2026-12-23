import { afterEach, describe, expect, it, vi } from "vitest";
import { makePayCommand } from "./pay.js";
import * as gateway from "./gateway.js";

// The real Circle session is covered in gateway.test.ts. Here it is replaced so
// the command's rail choice and output can be tested without any network.
vi.mock("./gateway.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./gateway.js")>();
  return { ...actual, loadGatewaySession: vi.fn() };
});

const FAKE_SECRET = "SDABELWZ4DABVQRAO2IH6GXLHIJADWG7ZEXRWBBV5JRJBZMSGYU5IQ33";
const GATEWAY_KEY = `0x${"ab".repeat(32)}`;
const ARC = "eip155:5042002";
const ARC_USDC = "0x3600000000000000000000000000000000000000";

const gwReq = {
  scheme: "exact",
  network: ARC,
  asset: ARC_USDC,
  amount: "10000",
  payTo: "0x1111111111111111111111111111111111111111",
  maxTimeoutSeconds: 604900,
  extra: { name: "GatewayWalletBatched", version: "1", verifyingContract: "0x2222222222222222222222222222222222222222" },
};
const stellarReq = {
  scheme: "exact",
  network: "stellar:testnet",
  asset: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  amount: "1000000",
  payTo: "GAATVGLRHZXFC66GEN5QNKD56HC5JJZVHQ3P7ZJNVCCI4WKLN44FICSC",
  maxTimeoutSeconds: 60,
  extra: { areFeesSponsored: true },
};

function challengeResponse(accepts: unknown[]) {
  const body = { x402Version: 2, resource: { url: "https://seller.test/paid" }, accepts };
  return new Response(JSON.stringify(body), {
    status: 402,
    headers: { "payment-required": Buffer.from(JSON.stringify(body)).toString("base64") },
  });
}

function stubSession(over: Partial<gateway.GatewaySession> = {}) {
  const session = {
    network: ARC,
    usdc: ARC_USDC,
    address: "0xbuyer",
    availableBalance: vi.fn(async () => ({ available: 1_000_000n })),
    sign: vi.fn(async (_r: unknown, v: number) => ({ x402Version: v, payload: { signature: "0xsig" } })),
    ...over,
  };
  vi.mocked(gateway.loadGatewaySession).mockResolvedValue(session as never);
  return session;
}

function run(args: string[]) {
  return makePayCommand().parseAsync(["node", "pay", "https://seller.test/paid", ...args]);
}

function trapExit() {
  return vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    throw new Error(`exit:${code}`);
  }) as never);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(gateway.loadGatewaySession).mockReset();
  delete process.env.VELLAR_GATEWAY_KEY;
});

describe("pay: Circle Gateway rail", () => {
  it("pays a Gateway-only seller with just a Gateway key (no Stellar secret needed)", async () => {
    const session = stubSession();
    const settled = Buffer.from(JSON.stringify({ success: true, transaction: "batch-ref-9" })).toString("base64");
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(challengeResponse([gwReq]))
      .mockResolvedValueOnce(new Response('{"content":"paid"}', { status: 200, headers: { "payment-response": settled } }));
    vi.stubGlobal("fetch", fetchSpy);
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});

    await run(["--gateway-key", GATEWAY_KEY]);

    expect(session.sign).toHaveBeenCalledTimes(1);
    expect(out.mock.calls.flat().join(" ")).toContain('{"content":"paid"}');
    expect(err.mock.calls.flat().join("\n")).toMatch(/Settlement: batch-ref-9/);
    const paidInit = fetchSpy.mock.calls[1]![1] as RequestInit;
    expect((paidInit.headers as Record<string, string>)["Payment-Signature"]).toBeTruthy();
  });

  it("keeps the Stellar rail as the default when both are offered and a Stellar secret is given", async () => {
    stubSession();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(challengeResponse([gwReq, stellarReq])));
    vi.spyOn(console, "error").mockImplementation(() => {});
    trapExit();

    // The Stellar path goes on to build a real Soroban payment, which cannot
    // succeed offline. What matters here is that Gateway was NOT chosen.
    await run(["--secret", FAKE_SECRET, "--gateway-key", GATEWAY_KEY]).catch(() => {});

    expect(gateway.loadGatewaySession).not.toHaveBeenCalled();
  });

  it("uses Gateway when the seller offers no payable Stellar option even if a Stellar secret is given", async () => {
    const session = stubSession();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(challengeResponse([gwReq]))
        .mockResolvedValueOnce(new Response("{}", { status: 200 })),
    );
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});

    await run(["--secret", FAKE_SECRET, "--gateway-key", GATEWAY_KEY]);

    expect(session.sign).toHaveBeenCalledTimes(1);
  });

  it("tells the user how to pay a Gateway seller when no Gateway key was given", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(challengeResponse([gwReq])));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    trapExit();

    await expect(run(["--secret", FAKE_SECRET])).rejects.toThrow("exit:1");

    expect(err.mock.calls.flat().join("\n")).toMatch(/--gateway-key-file or VELLAR_GATEWAY_KEY/);
  });

  it("exits with a clear message and signs nothing when the Gateway balance is too low", async () => {
    const session = stubSession({ availableBalance: vi.fn(async () => ({ available: 100n, formatted: "0.0001" })) });
    const fetchSpy = vi.fn().mockResolvedValueOnce(challengeResponse([gwReq]));
    vi.stubGlobal("fetch", fetchSpy);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    trapExit();

    await expect(run(["--gateway-key", GATEWAY_KEY])).rejects.toThrow("exit:1");

    expect(err.mock.calls.flat().join("\n")).toMatch(/Insufficient Gateway balance/);
    expect(session.sign).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledTimes(1); // the unpaid probe only
  });

  it("refuses a price above --max without signing", async () => {
    const session = stubSession();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(challengeResponse([gwReq])));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    trapExit();

    await expect(run(["--gateway-key", GATEWAY_KEY, "--max", "5000"])).rejects.toThrow("exit:1");

    expect(err.mock.calls.flat().join("\n")).toMatch(/exceeds --max/);
    expect(session.sign).not.toHaveBeenCalled();
  });

  it("reads the Gateway key from VELLAR_GATEWAY_KEY", async () => {
    process.env.VELLAR_GATEWAY_KEY = GATEWAY_KEY;
    stubSession();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(challengeResponse([gwReq])).mockResolvedValueOnce(new Response("{}", { status: 200 })),
    );
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});

    await run([]);

    expect(gateway.loadGatewaySession).toHaveBeenCalledWith(GATEWAY_KEY, "arcTestnet");
  });
});
