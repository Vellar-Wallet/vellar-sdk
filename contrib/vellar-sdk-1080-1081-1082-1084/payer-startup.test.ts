// #1081: the MCP payer refuses to start on an unfunded simulationSourceAccount.

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ConfigError } from "../../packages/mcp-x402-payer/src/errors";
import { createPayer } from "../../packages/mcp-x402-payer/src/payer";
import { createSpendLedger } from "../../packages/mcp-x402-payer/src/ledger";
import { createMcpServer } from "../../packages/mcp-x402-payer/src/server";
import { stubSigner, testEnv } from "../../packages/mcp-x402-payer/test/helpers";
import {
  InvalidSimulationSourceError,
  rpcAccountLookup,
  SimulationSourceCheckFailedError,
  UnfundedSimulationSourceError,
  type AccountLookup,
} from "./funded-account";
import { checkSimulationSourceAtStartup, startPayer, SIMULATION_SOURCE_ENV } from "./payer-startup";
import { loadConfig } from "../../packages/mcp-x402-payer/src/config";
import { VellarError } from "./vellar-error";

const FUNDED = Keypair.random().publicKey();
const UNFUNDED = Keypair.random().publicKey();
const WALLET = "CBIN4HTPJM2QLJ32DTRO6OCLIMM7TR7D74JDIPVQYLNYGL7SBWOXH5ND";

/** In-memory ledger: only FUNDED exists. Records every lookup. */
function ledgerLookup(existing: string[] = [FUNDED]) {
  const asked: string[] = [];
  const lookup: AccountLookup = async (address) => {
    asked.push(address);
    return { exists: existing.includes(address) };
  };
  return { lookup, asked, lookupFor: vi.fn((_rpcUrl: string) => lookup) };
}

function envWith(source: string | undefined, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return { ...testEnv(), ...(source !== undefined ? { [SIMULATION_SOURCE_ENV]: source } : {}), ...extra };
}

/** What bin.ts does after validation, built from the real payer pieces, with serving replaced by a spy. */
function realStart() {
  const served = vi.fn();
  const fetchImpl = vi.fn(async () => new Response("unexpected", { status: 500 }));
  const start = async (config: ReturnType<typeof loadConfig>) => {
    const ledger = createSpendLedger(config.ceilings);
    const payer = createPayer({ config, ledger, signer: stubSigner(), fetchImpl });
    served(createMcpServer({ payer, config, ledger }));
  };
  return { start, served, fetchImpl };
}

describe("startPayer — refuses to start on an unusable simulationSourceAccount", () => {
  it("happy path: a funded, distinct account passes and the server starts", async () => {
    const { lookupFor, asked } = ledgerLookup();
    const { start, served } = realStart();
    await startPayer({ env: envWith(FUNDED), checkVersion: () => {}, lookupFor, start });
    expect(asked).toEqual([FUNDED]);
    expect(served).toHaveBeenCalledOnce();
  });

  it("an unfunded account stops startup before the server exists or any payment is attempted", async () => {
    const { lookupFor } = ledgerLookup();
    const { start, served, fetchImpl } = realStart();
    const run = startPayer({ env: envWith(UNFUNDED), checkVersion: () => {}, lookupFor, start });

    await expect(run).rejects.toBeInstanceOf(UnfundedSimulationSourceError);
    expect(served).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("the unfunded error is actionable: names the account, the network and how to fund it", async () => {
    const { lookupFor } = ledgerLookup();
    const err = await startPayer({
      env: envWith(UNFUNDED),
      checkVersion: () => {},
      lookupFor,
      start: async () => {},
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(VellarError);
    expect(err).toMatchObject({ code: "X402_SIMULATION_SOURCE_UNFUNDED", account: UNFUNDED, network: "testnet" });
    const message = (err as Error).message;
    expect(message).toContain(UNFUNDED);
    expect(message).toContain("friendbot.stellar.org");
    expect(message).toMatch(/restart/);
  });

  it("mainnet's unfunded message does not point at friendbot", async () => {
    const { lookupFor } = ledgerLookup();
    const err = await startPayer({
      env: envWith(UNFUNDED, { VELLAR_X402_NETWORK: "mainnet" }),
      checkVersion: () => {},
      lookupFor,
      start: async () => {},
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnfundedSimulationSourceError);
    expect((err as Error).message).not.toContain("friendbot");
  });

  it("refuses the payer's own G-key as the simulation source, without asking the ledger", async () => {
    const secret = Keypair.random();
    const { lookupFor, asked } = ledgerLookup([secret.publicKey()]);
    const run = startPayer({
      env: { ...envWith(secret.publicKey()), VELLAR_X402_SECRET: secret.secret() },
      checkVersion: () => {},
      lookupFor,
      start: async () => {},
    });
    await expect(run).rejects.toThrow(/is the payer itself/);
    await expect(run).rejects.toBeInstanceOf(InvalidSimulationSourceError);
    expect(asked).toEqual([]);
  });

  it("refuses a contract address (the smart-account wallet) with a message saying why", async () => {
    const { lookupFor } = ledgerLookup();
    const run = startPayer({
      env: envWith(WALLET, { VELLAR_X402_WALLET: WALLET }),
      checkVersion: () => {},
      lookupFor,
      start: async () => {},
    });
    await expect(run).rejects.toThrow(/contract \(C…\) address/);
  });

  it("refuses a malformed account", async () => {
    const { lookupFor } = ledgerLookup();
    await expect(
      startPayer({ env: envWith("GNOTANACCOUNT"), checkVersion: () => {}, lookupFor, start: async () => {} }),
    ).rejects.toMatchObject({ code: "X402_SIMULATION_SOURCE_INVALID" });
  });

  it("an RPC failure is reported as an inconclusive check, never as an unfunded account", async () => {
    const lookupFor = () => async () => {
      throw new Error("connect ECONNREFUSED 127.0.0.1:8000");
    };
    const { start, served } = realStart();
    const err = await startPayer({ env: envWith(FUNDED), checkVersion: () => {}, lookupFor, start }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(SimulationSourceCheckFailedError);
    expect(err).not.toBeInstanceOf(UnfundedSimulationSourceError);
    expect((err as Error).message).toContain("ECONNREFUSED");
    expect(served).not.toHaveBeenCalled();
  });

  it("set-but-empty is a ConfigError, not a silently skipped check", async () => {
    const { lookupFor } = ledgerLookup();
    await expect(
      startPayer({ env: envWith("  "), checkVersion: () => {}, lookupFor, start: async () => {} }),
    ).rejects.toBeInstanceOf(ConfigError);
  });

  it("the version floor still runs first: a failing version check stops startup before the ledger is asked", async () => {
    const { lookupFor, asked } = ledgerLookup();
    const start = vi.fn(async () => {});
    await expect(
      startPayer({
        env: envWith(FUNDED),
        checkVersion: () => {
          throw new Error("vellar-sdk too old");
        },
        lookupFor,
        start,
      }),
    ).rejects.toThrow("vellar-sdk too old");
    expect(asked).toEqual([]);
    expect(start).not.toHaveBeenCalled();
  });

  it("with no simulation source configured the check is skipped and the payer starts as it does today", async () => {
    const { lookupFor } = ledgerLookup();
    const { start, served } = realStart();
    await startPayer({ env: envWith(undefined), checkVersion: () => {}, lookupFor, start });
    expect(lookupFor).not.toHaveBeenCalled();
    expect(served).toHaveBeenCalledOnce();
  });
});

describe("checkSimulationSourceAtStartup — RPC URL selection", () => {
  it("uses VELLAR_X402_RPC_URL when set, else the network default", async () => {
    const a = ledgerLookup();
    await checkSimulationSourceAtStartup({
      env: envWith(FUNDED),
      config: loadConfig(envWith(FUNDED, { VELLAR_X402_RPC_URL: "https://rpc.example/soroban" })),
      lookupFor: a.lookupFor,
    });
    expect(a.lookupFor).toHaveBeenCalledWith("https://rpc.example/soroban");

    const b = ledgerLookup();
    const result = await checkSimulationSourceAtStartup({
      env: envWith(FUNDED),
      config: loadConfig(envWith(FUNDED)),
      lookupFor: b.lookupFor,
    });
    expect(b.lookupFor).toHaveBeenCalledWith("https://soroban-testnet.stellar.org");
    expect(result).toEqual({ checked: true, account: FUNDED });
  });
});

// The default lookup against a real (loopback) JSON-RPC endpoint, so the
// getLedgerEntries request and response handling is the real stellar-sdk code.
describe("rpcAccountLookup — real stellar-sdk against a loopback Soroban RPC", () => {
  let server: Server;
  let url: string;
  let mode: "exists" | "missing" | "error" = "missing";
  const requested: string[] = [];

  function accountEntryXdr(address: string): { key: string; xdr: string } {
    const accountId = Keypair.fromPublicKey(address).xdrPublicKey();
    const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId }));
    const data = xdr.LedgerEntryData.account(
      new xdr.AccountEntry({
        accountId,
        balance: xdr.Int64.fromString("100000000"),
        seqNum: xdr.Int64.fromString("1"),
        numSubEntries: 0,
        inflationDest: null,
        flags: 0,
        homeDomain: "",
        thresholds: Buffer.from([1, 0, 0, 0]),
        signers: [],
        ext: new xdr.AccountEntryExt(0),
      }),
    );
    return { key: key.toXDR("base64"), xdr: data.toXDR("base64") };
  }

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const call = JSON.parse(body) as { id: number; method: string; params: { keys: string[] } };
        requested.push(call.method);
        if (mode === "error") {
          res.writeHead(503).end("unavailable");
          return;
        }
        const address = Keypair.fromPublicKey(FUNDED).publicKey();
        const entries =
          mode === "exists" ? [{ ...accountEntryXdr(address), lastModifiedLedgerSeq: 10 }] : [];
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: call.id, result: { entries, latestLedger: 100 } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it("an account with a ledger entry exists", async () => {
    mode = "exists";
    await expect(rpcAccountLookup(url, { allowHttp: true })(FUNDED)).resolves.toEqual({ exists: true });
    expect(requested.at(-1)).toBe("getLedgerEntries");
  });

  it("no ledger entry means not funded", async () => {
    mode = "missing";
    await expect(rpcAccountLookup(url, { allowHttp: true })(UNFUNDED)).resolves.toEqual({ exists: false });
  });

  it("an RPC error throws instead of answering 'not funded'", async () => {
    mode = "error";
    await expect(rpcAccountLookup(url, { allowHttp: true })(FUNDED)).rejects.toThrow();
  });

  it("end to end: an unfunded account on a real RPC response stops startup", async () => {
    mode = "missing";
    const start = vi.fn(async () => {});
    await expect(
      startPayer({
        env: envWith(UNFUNDED, { VELLAR_X402_RPC_URL: url }),
        checkVersion: () => {},
        lookupFor: (rpcUrl) => rpcAccountLookup(rpcUrl, { allowHttp: true }),
        start,
      }),
    ).rejects.toBeInstanceOf(UnfundedSimulationSourceError);
    expect(start).not.toHaveBeenCalled();
  });
});
