import { describe, expect, it, vi } from "vitest";
import type { PaymentRequired, PaymentRequirements } from "@x402/core/types";
import {
  GATEWAY_BATCH_NAME,
  GatewayPaymentError,
  InsufficientGatewayBalanceError,
  decodeSettlementHeader,
  encodeGatewayPaymentHeader,
  explainGatewayRejection,
  isGatewayRequirement,
  loadGatewaySession,
  offersGateway,
  payGateway,
  selectGatewayRequirement,
  type GatewaySession,
} from "./gateway.js";

const ARC = "eip155:5042002";
const ARC_USDC = "0x3600000000000000000000000000000000000000";

function gw(over: Record<string, unknown> = {}): PaymentRequirements {
  return {
    scheme: "exact",
    network: ARC,
    asset: ARC_USDC,
    amount: "10000",
    payTo: "0x1111111111111111111111111111111111111111",
    maxTimeoutSeconds: 604900,
    extra: { name: GATEWAY_BATCH_NAME, version: "1", verifyingContract: "0x2222222222222222222222222222222222222222" },
    ...over,
  } as PaymentRequirements;
}

const stellar = {
  scheme: "exact",
  network: "stellar:testnet",
  asset: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  amount: "1000000",
  payTo: "GAATVGLRHZXFC66GEN5QNKD56HC5JJZVHQ3P7ZJNVCCI4WKLN44FICSC",
  maxTimeoutSeconds: 60,
  extra: { areFeesSponsored: true },
} as unknown as PaymentRequirements;

function challenge(accepts: PaymentRequirements[]): PaymentRequired {
  return {
    x402Version: 2,
    resource: { url: "https://seller.test/paid", description: "d", mimeType: "application/json" },
    accepts,
  } as PaymentRequired;
}

function fakeSession(over: Partial<GatewaySession> = {}) {
  return {
    network: ARC,
    usdc: ARC_USDC,
    address: "0xbuyer",
    availableBalance: vi.fn(async () => ({ available: 1_000_000n, formatted: "1.0" })),
    sign: vi.fn(async (_r: PaymentRequirements, v: number) => ({ x402Version: v, payload: { signature: "0xsig" } })),
    ...over,
  } as GatewaySession & {
    availableBalance: ReturnType<typeof vi.fn>;
    sign: ReturnType<typeof vi.fn>;
  };
}

function okFetch(settlement: object = { success: true, transaction: "batch-ref-1", payer: "0xbuyer" }) {
  return vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response('{"content":"paid"}', {
      status: 200,
      headers: {
        "content-type": "application/json",
        "payment-response": Buffer.from(JSON.stringify(settlement)).toString("base64"),
      },
    }),
  );
}

describe("requirement detection", () => {
  it("recognises a Gateway batch requirement and nothing else", () => {
    expect(isGatewayRequirement(gw())).toBe(true);
    expect(isGatewayRequirement(stellar)).toBe(false);
    expect(isGatewayRequirement(gw({ extra: { name: "USDC" } }))).toBe(false);
    expect(isGatewayRequirement(gw({ extra: undefined }))).toBe(false);
    expect(isGatewayRequirement(gw({ scheme: "upto" }))).toBe(false);
  });

  it("reports whether a challenge offers Gateway at all", () => {
    expect(offersGateway([stellar])).toBe(false);
    expect(offersGateway([stellar, gw()])).toBe(true);
  });
});

describe("selectGatewayRequirement", () => {
  it("picks the Gateway option on the configured network and USDC", () => {
    expect(selectGatewayRequirement([stellar, gw()], ARC, ARC_USDC).chosen).toEqual(gw());
  });

  it("matches the asset case-insensitively", () => {
    const mixed = gw({ asset: ARC_USDC.toUpperCase().replace("0X", "0x") });
    expect(selectGatewayRequirement([mixed], ARC, ARC_USDC).chosen).toBe(mixed);
  });

  it("takes the cheapest when several qualify", () => {
    const cheap = gw({ amount: "500" });
    expect(selectGatewayRequirement([gw(), cheap], ARC, ARC_USDC).chosen).toBe(cheap);
  });

  it("refuses a Gateway option on another network and says where it is offered", () => {
    const r = selectGatewayRequirement([gw({ network: "eip155:84532" })], ARC, ARC_USDC);
    expect(r.chosen).toBeUndefined();
    expect(r.reason).toMatch(/eip155:84532/);
  });

  it("refuses a Gateway option in a different asset", () => {
    const r = selectGatewayRequirement([gw({ asset: "0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a" })], ARC, ARC_USDC);
    expect(r.chosen).toBeUndefined();
  });

  it("explains when the seller offers no Gateway option", () => {
    expect(selectGatewayRequirement([stellar], ARC, ARC_USDC).reason).toMatch(/does not offer a Gateway/);
  });
});

describe("header encoding", () => {
  it("round-trips the signed payload with the resource and the accepted option", () => {
    const header = encodeGatewayPaymentHeader({ x402Version: 2, payload: { s: 1 } }, challenge([gw()]), gw());
    const decoded = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
    expect(decoded).toMatchObject({ x402Version: 2, payload: { s: 1 }, accepted: gw() });
    expect(decoded.resource.url).toBe("https://seller.test/paid");
  });

  it("decodes a settlement header and ignores garbage", () => {
    const h = Buffer.from(JSON.stringify({ success: true, transaction: "t" })).toString("base64");
    expect(decodeSettlementHeader(h)).toMatchObject({ transaction: "t" });
    expect(decodeSettlementHeader("%%%not-base64-json")).toBeUndefined();
    expect(decodeSettlementHeader(null)).toBeUndefined();
  });
});

describe("payGateway", () => {
  it("signs once, sends the payment header, and returns the settlement", async () => {
    const session = fakeSession();
    const fetchImpl = okFetch();
    const out = await payGateway({
      url: "https://seller.test/paid",
      method: "GET",
      required: challenge([gw()]),
      maxAmount: 50_000n,
      session,
      fetchImpl: fetchImpl as never,
    });

    expect(session.sign).toHaveBeenCalledTimes(1);
    expect(out.price).toBe(10_000n);
    expect(out.settlement?.transaction).toBe("batch-ref-1");
    const [, init] = fetchImpl.mock.calls[0]!;
    const sent = (init!.headers as Record<string, string>)["Payment-Signature"]!;
    expect(JSON.parse(Buffer.from(sent, "base64").toString("utf8")).accepted).toEqual(gw());
  });

  it("refuses a price above --max and signs nothing", async () => {
    const session = fakeSession();
    const fetchImpl = okFetch();
    await expect(
      payGateway({ url: "u", method: "GET", required: challenge([gw()]), maxAmount: 9_999n, session, fetchImpl: fetchImpl as never }),
    ).rejects.toThrow(/exceeds --max/);
    expect(session.sign).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails with the exact shortfall when the Gateway balance is too low, before signing", async () => {
    const session = fakeSession({ availableBalance: vi.fn(async () => ({ available: 2_500n, formatted: "0.0025" })) });
    const fetchImpl = okFetch();
    const err = await payGateway({
      url: "u",
      method: "GET",
      required: challenge([gw()]),
      maxAmount: 50_000n,
      session,
      fetchImpl: fetchImpl as never,
    }).catch((e) => e);

    expect(err).toBeInstanceOf(InsufficientGatewayBalanceError);
    expect(err.available).toBe(2_500n);
    expect(err.required).toBe(10_000n);
    expect(err.message).toMatch(/Deposit USDC into Gateway/);
    expect(session.sign).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("still pays when the balance cannot be read, leaving Circle to decide", async () => {
    const session = fakeSession({ availableBalance: vi.fn(async () => undefined) });
    const out = await payGateway({
      url: "u",
      method: "GET",
      required: challenge([gw()]),
      maxAmount: 50_000n,
      session,
      fetchImpl: okFetch() as never,
    });
    expect(out.response.status).toBe(200);
  });

  it("does not retry a rejected payment", async () => {
    const session = fakeSession();
    const fetchImpl = vi.fn(async () => new Response('{"error":"Insufficient balance"}', { status: 402 }));
    const out = await payGateway({
      url: "u",
      method: "GET",
      required: challenge([gw()]),
      maxAmount: 50_000n,
      session,
      fetchImpl: fetchImpl as never,
    });
    expect(out.response.status).toBe(402);
    expect(session.sign).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(explainGatewayRejection(out.text)).toMatch(/Deposit more USDC/);
  });

  it("rejects a non-integer price without signing", async () => {
    const session = fakeSession();
    await expect(
      payGateway({
        url: "u",
        method: "GET",
        required: challenge([gw({ amount: "1e5" })]),
        maxAmount: 50_000n,
        session,
        fetchImpl: okFetch() as never,
      }),
    ).rejects.toBeInstanceOf(GatewayPaymentError);
    expect(session.sign).not.toHaveBeenCalled();
  });

  it("sends the body for non-GET methods", async () => {
    const fetchImpl = okFetch();
    await payGateway({
      url: "u",
      method: "POST",
      body: '{"a":1}',
      required: challenge([gw()]),
      maxAmount: 50_000n,
      session: fakeSession(),
      fetchImpl: fetchImpl as never,
    });
    const [, init] = fetchImpl.mock.calls[0]!;
    expect(init!.body).toBe('{"a":1}');
  });
});

describe("loadGatewaySession (real Circle client, no network)", () => {
  // A throwaway key used only to sign locally. Never funded.
  const KEY = `0x${"ab".repeat(32)}`;

  it("derives the Arc testnet network and USDC address from Circle's own config", async () => {
    const s = await loadGatewaySession(KEY, "arcTestnet");
    expect(s.network).toBe(ARC);
    expect(s.usdc.toLowerCase()).toBe(ARC_USDC);
    expect(s.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });

  it("produces a real EIP-712 signature for a Gateway requirement", async () => {
    const s = await loadGatewaySession(KEY, "arcTestnet");
    const signed = await s.sign(gw(), 2);
    expect(signed.x402Version).toBe(2);
    expect(JSON.stringify(signed.payload)).toMatch(/0x[0-9a-fA-F]{130}/);
  });

  it("rejects a malformed key without echoing it", async () => {
    const bad = "0xnot-a-real-key-SECRETVALUE";
    const err = await loadGatewaySession(bad, "arcTestnet").catch((e) => e);
    expect(err).toBeInstanceOf(GatewayPaymentError);
    expect(err.message).not.toContain("SECRETVALUE");
  });

  it("rejects an unknown chain", async () => {
    await expect(loadGatewaySession(KEY, "nopechain")).rejects.toThrow(/unknown Gateway chain/);
  });
});
