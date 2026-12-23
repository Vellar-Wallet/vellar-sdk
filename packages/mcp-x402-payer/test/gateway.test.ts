import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PaymentRejectedError } from "vellar-sdk/x402-guards";
import { describe, expect, it, vi } from "vitest";
import { ConfigError, IndeterminateSettlementError, InsufficientGatewayBalanceError, SessionCeilingExceededError } from "../src/errors.js";
import { DEFAULT_GATEWAY_CHAIN, loadGatewayConfig } from "../src/gateway-config.js";
import {
  GATEWAY_BATCH_NAME,
  createGatewayRail,
  createRoutingPayer,
  isGatewayRequirement,
  loadGatewaySession,
  mergeLedgers,
  type GatewaySession,
} from "../src/gateway.js";
import { createSpendLedger } from "../src/ledger.js";
import type { Payer } from "../src/payer.js";
import type { X402Challenge, X402Requirement } from "../src/protocol.js";
import { ASSET_A, b64, requirement, testConfig } from "./helpers.js";

const ARC = "eip155:5042002";
const ARC_USDC = "0x3600000000000000000000000000000000000000";
// A throwaway key used only to sign locally in these tests. Never funded.
const KEY = `0x${"cd".repeat(32)}`;

function gwReq(over: Partial<X402Requirement> = {}): X402Requirement {
  return {
    scheme: "exact",
    network: ARC,
    asset: ARC_USDC,
    amount: "10000",
    payTo: "0x1111111111111111111111111111111111111111",
    maxTimeoutSeconds: 604900,
    extra: { name: GATEWAY_BATCH_NAME, version: "1", verifyingContract: "0x2222222222222222222222222222222222222222" },
    ...over,
  };
}

function challenge(accepts: X402Requirement[]): X402Challenge {
  return { x402Version: 2, resource: { url: "https://seller.test/paid", description: "d" }, accepts };
}

function fakeSession(over: Partial<GatewaySession> = {}) {
  return {
    network: ARC,
    usdc: ARC_USDC,
    address: "0xbuyer",
    availableBalance: vi.fn(async () => ({ available: 1_000_000n, formatted: "1.0" })),
    sign: vi.fn(async (_r: X402Requirement, v: number) => ({ x402Version: v, payload: { signature: "0xsig" } })),
    ...over,
  } as GatewaySession & { availableBalance: ReturnType<typeof vi.fn>; sign: ReturnType<typeof vi.fn> };
}

const settledHeader = (o: object = { success: true, transaction: "batch-ref-1", payer: "0xbuyer" }) => b64(o);

function paidOk(body = '{"content":"paid"}') {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "application/json", "payment-response": settledHeader() },
  });
}

function rail(opts: { session?: ReturnType<typeof fakeSession>; ceiling?: bigint; fetchImpl?: unknown } = {}) {
  const session = opts.session ?? fakeSession();
  const fetchImpl = (opts.fetchImpl ?? vi.fn(async () => paidOk())) as ReturnType<typeof vi.fn>;
  const r = createGatewayRail({
    config: testConfig(),
    gateway: { ceiling: opts.ceiling ?? 100_000n },
    session,
    fetchImpl: fetchImpl as never,
  });
  return { r, session, fetchImpl };
}

describe("loadGatewayConfig", () => {
  it("is off (undefined) when nothing is set", () => {
    expect(loadGatewayConfig({})).toBeUndefined();
  });

  it("refuses chain or ceiling without a key rather than silently ignoring them", () => {
    expect(() => loadGatewayConfig({ VELLAR_X402_GATEWAY_CEILING: "1000" })).toThrow(/no Gateway key is/);
    expect(() => loadGatewayConfig({ VELLAR_X402_GATEWAY_CHAIN: "arcTestnet" })).toThrow(ConfigError);
  });

  it("requires an explicit ceiling and never defaults it", () => {
    expect(() => loadGatewayConfig({ VELLAR_X402_GATEWAY_KEY: KEY })).toThrow(/VELLAR_X402_GATEWAY_CEILING is required/);
    expect(() => loadGatewayConfig({ VELLAR_X402_GATEWAY_KEY: KEY, VELLAR_X402_GATEWAY_CEILING: "0" })).toThrow(/is 0/);
    expect(() => loadGatewayConfig({ VELLAR_X402_GATEWAY_KEY: KEY, VELLAR_X402_GATEWAY_CEILING: "1.5" })).toThrow(/integer/);
  });

  it("defaults to Arc testnet and keeps the key out of enumerable output", () => {
    const c = loadGatewayConfig({ VELLAR_X402_GATEWAY_KEY: KEY, VELLAR_X402_GATEWAY_CEILING: "250000" })!;
    expect(c.chain).toBe(DEFAULT_GATEWAY_CHAIN);
    expect(c.ceiling).toBe(250_000n);
    expect(c.privateKey).toBe(KEY);
    expect(JSON.stringify({ ...c, ceiling: c.ceiling.toString() })).not.toContain(KEY);
    expect(Object.keys(c)).not.toContain("privateKey");
  });

  it("rejects a malformed key without echoing it", () => {
    const bad = "0xSECRETVALUE-not-hex";
    try {
      loadGatewayConfig({ VELLAR_X402_GATEWAY_KEY: bad, VELLAR_X402_GATEWAY_CEILING: "1000" });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as Error).message).not.toContain("SECRETVALUE");
    }
  });

  it("refuses both an inline key and a key file", () => {
    expect(() =>
      loadGatewayConfig({ VELLAR_X402_GATEWAY_KEY: KEY, VELLAR_X402_GATEWAY_KEY_FILE: "/x", VELLAR_X402_GATEWAY_CEILING: "1" }),
    ).toThrow(/exactly one/);
  });

  it("reads the key from a file", () => {
    const dir = mkdtempSync(join(tmpdir(), "gw-key-"));
    const file = join(dir, "key");
    writeFileSync(file, `${KEY}\n`);
    const c = loadGatewayConfig({ VELLAR_X402_GATEWAY_KEY_FILE: file, VELLAR_X402_GATEWAY_CEILING: "1000" })!;
    expect(c.privateKey).toBe(KEY);
  });

  it("names the path, not the contents, when the key file is unreadable", () => {
    expect(() =>
      loadGatewayConfig({ VELLAR_X402_GATEWAY_KEY_FILE: "/definitely/not/here", VELLAR_X402_GATEWAY_CEILING: "1000" }),
    ).toThrow(/\/definitely\/not\/here/);
  });
});

describe("isGatewayRequirement", () => {
  it("matches only an exact-scheme requirement carrying the batching marker", () => {
    expect(isGatewayRequirement(gwReq())).toBe(true);
    expect(isGatewayRequirement(requirement())).toBe(false);
    expect(isGatewayRequirement(gwReq({ extra: { name: "USDC" } }))).toBe(false);
    expect(isGatewayRequirement(gwReq({ extra: null }))).toBe(false);
    expect(isGatewayRequirement(gwReq({ scheme: "upto" }))).toBe(false);
  });
});

describe("gateway rail: pay", () => {
  it("signs once, sends the payment header, debits the ledger and reports the settlement", async () => {
    const { r, session, fetchImpl } = rail();
    const result = await r.pay("https://seller.test/paid", "50000", challenge([gwReq()]));

    expect(session.sign).toHaveBeenCalledTimes(1);
    expect(result.paid).toBe(true);
    expect(result.settlement).toMatchObject({ transaction: "batch-ref-1", payer: "0xbuyer", amount: "10000", network: ARC, asset: ARC_USDC });
    expect(result.sessionRemaining).toBe("90000");
    expect(r.ledger.remainingFor(ARC_USDC)).toBe(90_000n);

    const [, init] = fetchImpl.mock.calls[0]!;
    const sent = JSON.parse(Buffer.from((init.headers as Record<string, string>)["Payment-Signature"]!, "base64").toString("utf8"));
    expect(sent.accepted).toEqual(gwReq());
    expect(sent.resource.url).toBe("https://seller.test/paid");
  });

  it("refuses a price above max_amount before signing", async () => {
    const { r, session, fetchImpl } = rail();
    await expect(r.pay("u", "9999", challenge([gwReq()]))).rejects.toBeInstanceOf(PaymentRejectedError);
    expect(session.sign).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses when the session ceiling would be exceeded, and counts payments cumulatively", async () => {
    const { r, session } = rail({ ceiling: 25_000n });
    await r.pay("u", "50000", challenge([gwReq()]));
    await r.pay("u", "50000", challenge([gwReq()]));
    await expect(r.pay("u", "50000", challenge([gwReq()]))).rejects.toBeInstanceOf(SessionCeilingExceededError);
    expect(session.sign).toHaveBeenCalledTimes(2);
  });

  it("never exceeds the ceiling under concurrent calls", async () => {
    const { r, session } = rail({ ceiling: 30_000n });
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => r.pay("u", "50000", challenge([gwReq()]))),
    );
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(3);
    expect(session.sign).toHaveBeenCalledTimes(3);
    expect(r.ledger.remainingFor(ARC_USDC)).toBe(0n);
  });

  it("reports an insufficient Gateway balance with exact numbers and spends nothing", async () => {
    const session = fakeSession({ availableBalance: vi.fn(async () => ({ available: 4_000n, formatted: "0.004" })) });
    const { r, fetchImpl } = rail({ session });
    const err = await r.pay("u", "50000", challenge([gwReq()])).catch((e) => e);

    expect(err).toBeInstanceOf(InsufficientGatewayBalanceError);
    expect(err.available).toBe(4_000n);
    expect(err.required).toBe(10_000n);
    expect(session.sign).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(r.ledger.remainingFor(ARC_USDC)).toBe(100_000n);
  });

  it("still pays when the balance cannot be read, leaving Circle to decide", async () => {
    const { r } = rail({ session: fakeSession({ availableBalance: vi.fn(async () => undefined) }) });
    expect((await r.pay("u", "50000", challenge([gwReq()]))).paid).toBe(true);
  });

  it("treats a 4xx on the paid request as a rejection: nothing debited, no retry", async () => {
    const fetchImpl = vi.fn(async () => new Response('{"error":"Insufficient balance"}', { status: 402 }));
    const { r, session } = rail({ fetchImpl });
    const err = await r.pay("u", "50000", challenge([gwReq()])).catch((e) => e);

    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect(err.message).toMatch(/Nothing was spent/);
    expect(err.message).toMatch(/deposit USDC into Gateway/);
    expect(session.sign).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(r.ledger.remainingFor(ARC_USDC)).toBe(100_000n);
  });

  it("treats a 5xx after payment as indeterminate: debited, reported, not retried", async () => {
    const fetchImpl = vi.fn(async () => new Response("boom", { status: 502 }));
    const { r, session } = rail({ fetchImpl });
    await expect(r.pay("u", "50000", challenge([gwReq()]))).rejects.toBeInstanceOf(IndeterminateSettlementError);
    expect(session.sign).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(r.ledger.remainingFor(ARC_USDC)).toBe(90_000n);
  });

  it("refuses a Gateway option on another network, naming where the seller offers it", async () => {
    const { r, session } = rail();
    const err = await r.pay("u", "50000", challenge([gwReq({ network: "eip155:84532" })])).catch((e) => e);
    expect(err).toBeInstanceOf(PaymentRejectedError);
    expect(err.message).toMatch(/eip155:84532/);
    expect(session.sign).not.toHaveBeenCalled();
  });

  it("refuses a Gateway option in another asset", async () => {
    const { r, session } = rail();
    await expect(
      r.pay("u", "50000", challenge([gwReq({ asset: "0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a" })])),
    ).rejects.toBeInstanceOf(PaymentRejectedError);
    expect(session.sign).not.toHaveBeenCalled();
  });

  it("refuses a non-integer price and a non-integer max_amount", async () => {
    const { r, session } = rail();
    await expect(r.pay("u", "50000", challenge([gwReq({ amount: "1e4" })]))).rejects.toBeInstanceOf(PaymentRejectedError);
    await expect(r.pay("u", "1e5", challenge([gwReq()]))).rejects.toBeInstanceOf(PaymentRejectedError);
    expect(session.sign).not.toHaveBeenCalled();
  });

  it("never puts the key in an error or a result", async () => {
    const { r } = rail({ fetchImpl: vi.fn(async () => new Response("nope", { status: 402 })) });
    const err = await r.pay("u", "50000", challenge([gwReq()])).catch((e) => e);
    expect(String(err.message)).not.toContain(KEY);
  });
});

describe("gateway rail: quote", () => {
  it("reports the selected option and remaining ceiling without signing", () => {
    const { r, session } = rail();
    const q = r.quote("https://seller.test/paid", challenge([gwReq()]), 402);
    expect(q.payable).toBe(true);
    expect(q.selected).toMatchObject({ amount: "10000", network: ARC, feesSponsored: false });
    expect(q.sessionRemaining).toBe("100000");
    expect(session.sign).not.toHaveBeenCalled();
    expect(session.availableBalance).not.toHaveBeenCalled();
  });

  it("reports a refusal rather than throwing when over the ceiling", () => {
    const { r } = rail({ ceiling: 5_000n });
    const q = r.quote("u", challenge([gwReq()]), 402);
    expect(q.payable).toBe(false);
    expect(q.refusal).toMatch(/exceeds this session's remaining Gateway ceiling/);
  });

  it("reports why no option is payable", () => {
    const { r } = rail();
    const q = r.quote("u", challenge([requirement()]), 402);
    expect(q.payable).toBe(false);
    expect(q.refusal).toMatch(/no Gateway/);
  });
});

describe("routing payer", () => {
  function stubStellar() {
    return {
      payerAddress: "GSTELLAR",
      quote: vi.fn(async (url: string) => ({ url, requiresPayment: true, payable: true, status: 402 })),
      pay: vi.fn(async (url: string) => ({ url, paid: true, content: { contentType: "text/plain", bytes: 0 }, status: 200 })),
    } satisfies Payer;
  }

  function route(accepts: X402Challenge["accepts"] | "free") {
    const stellar = stubStellar();
    const { r } = rail();
    const gatewayPay = vi.spyOn(r, "pay");
    const body = accepts === "free" ? undefined : challenge(accepts);
    const fetchImpl = vi.fn(async () =>
      body
        ? new Response("{}", { status: 402, headers: { "payment-required": b64(body) } })
        : new Response("free", { status: 200 }),
    );
    const config = testConfig();
    const payer = createRoutingPayer({ stellar, gateway: r, config, fetchImpl: fetchImpl as never });
    return { payer, stellar, gatewayPay };
  }

  it("keeps the Stellar address as the payer's address", () => {
    expect(route([requirement()]).payer.payerAddress).toBe("GSTELLAR");
  });

  it("uses Stellar for a Stellar-only seller", async () => {
    const { payer, stellar, gatewayPay } = route([requirement()]);
    await payer.pay("https://seller.test/paid", "1000");
    expect(stellar.pay).toHaveBeenCalledTimes(1);
    expect(gatewayPay).not.toHaveBeenCalled();
  });

  it("uses Gateway for a Gateway-only seller", async () => {
    const { payer, stellar, gatewayPay } = route([gwReq()]);
    const result = await payer.pay("https://seller.test/paid", "50000");
    expect(gatewayPay).toHaveBeenCalledTimes(1);
    expect(stellar.pay).not.toHaveBeenCalled();
    expect(result.settlement?.network).toBe(ARC);
  });

  it("prefers Stellar when the seller offers both and Stellar is payable", async () => {
    const { payer, stellar, gatewayPay } = route([gwReq(), requirement({ asset: ASSET_A })]);
    await payer.pay("https://seller.test/paid", "1000");
    expect(stellar.pay).toHaveBeenCalledTimes(1);
    expect(gatewayPay).not.toHaveBeenCalled();
  });

  it("falls back to Gateway when the Stellar option is in an asset this server does not allow", async () => {
    const { payer, stellar, gatewayPay } = route([
      gwReq(),
      requirement({ asset: "CBIN4HTPJM2QLJ32DTRO6OCLIMM7TR7D74JDIPVQYLNYGL7SBWOXH5NX" }),
    ]);
    await payer.pay("https://seller.test/paid", "50000");
    expect(gatewayPay).toHaveBeenCalledTimes(1);
    expect(stellar.pay).not.toHaveBeenCalled();
  });

  it("leaves a free resource to the Stellar payer", async () => {
    const { payer, stellar, gatewayPay } = route("free");
    await payer.pay("https://seller.test/free", "1000");
    expect(stellar.pay).toHaveBeenCalledTimes(1);
    expect(gatewayPay).not.toHaveBeenCalled();
  });

  it("routes a quote the same way", async () => {
    const gw = route([gwReq()]);
    const q = await gw.payer.quote("https://seller.test/paid");
    expect(q.selected?.network).toBe(ARC);
    expect(gw.stellar.quote).not.toHaveBeenCalled();

    const st = route([requirement()]);
    await st.payer.quote("https://seller.test/paid");
    expect(st.stellar.quote).toHaveBeenCalledTimes(1);
  });
});

describe("mergeLedgers", () => {
  it("routes by asset, keeps each ceiling separate, and snapshots both", () => {
    const stellar = createSpendLedger(new Map([[ASSET_A, 1000n]]));
    const gateway = createSpendLedger(new Map([[ARC_USDC, 50n]]));
    const merged = mergeLedgers(stellar, gateway, ARC_USDC);

    merged.record(ARC_USDC, 20n);
    merged.record(ASSET_A, 100n);
    expect(merged.remainingFor(ARC_USDC)).toBe(30n);
    expect(merged.remainingFor(ASSET_A)).toBe(900n);
    expect(() => merged.assertWithinCeiling(ARC_USDC, 31n)).toThrow(SessionCeilingExceededError);
    expect(merged.snapshot().map((s) => s.asset).sort()).toEqual([ASSET_A, ARC_USDC].sort());
  });
});

describe("loadGatewaySession (real Circle client, no network)", () => {
  const cfg = (chain = "arcTestnet") => loadGatewayConfig({ VELLAR_X402_GATEWAY_KEY: KEY, VELLAR_X402_GATEWAY_CEILING: "1000", VELLAR_X402_GATEWAY_CHAIN: chain })!;

  it("derives Arc testnet and its USDC from Circle's own configuration", async () => {
    const s = await loadGatewaySession(cfg());
    expect(s.network).toBe(ARC);
    expect(s.usdc.toLowerCase()).toBe(ARC_USDC);
    expect(s.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });

  it("produces a real EIP-712 signature for a Gateway requirement", async () => {
    const s = await loadGatewaySession(cfg());
    const signed = await s.sign(gwReq(), 2);
    expect(signed.x402Version).toBe(2);
    expect(JSON.stringify(signed.payload)).toMatch(/0x[0-9a-fA-F]{130}/);
  });

  it("rejects an unknown chain with a message that does not contain the key", async () => {
    const err = await loadGatewaySession(cfg("nopechain")).catch((e) => e);
    expect(err.message).toMatch(/Unknown Gateway chain/);
    expect(err.message).not.toContain(KEY);
  });
});
