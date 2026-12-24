import { describe, expect, it } from "vitest";
import { createPayer } from "../src/payer.js";
import { payAndCall } from "../src/pay-and-call.js";
import {
  ASSET_A,
  challenge,
  response402,
  responsePaid,
  responseSettleFailed,
  scriptedFetch,
  stubSigner,
  testConfig,
  testLedger,
} from "./helpers.js";

const URL = "https://res.test/paid";

describe("expired auth entry retry", () => {
  it("re-signs a fresh payload instead of resubmitting the stale one", async () => {
    const signer = stubSigner();
    const config = testConfig();
    const ledger = testLedger(config);
    const fetchImpl = scriptedFetch([
      response402(challenge()),
      responseSettleFailed("auth_entry_expired"),
      responsePaid("expired-retry-ok"),
    ]);
    const payer = createPayer({ config, ledger, signer, fetchImpl });

    const result = await payer.pay(URL, "1000");
    expect(result.paid).toBe(true);
    expect(signer.calls).toHaveLength(2);
    expect(ledger.remainingFor(ASSET_A)).toBe(1_000_000n - 1000n);
  });

  it("pay-and-call records only the successful attempt in the ledger", async () => {
    const signer = stubSigner();
    const config = testConfig();
    const ledger = testLedger(config);
    const search = {
      ok: true,
      status: 200,
      json: async () => ({
        resources: [
          {
            resource: URL,
            accepts: [
              {
                scheme: "exact",
                network: "stellar:testnet",
                amount: "1000",
                asset: ASSET_A,
                extra: { areFeesSponsored: true },
              },
            ],
          },
        ],
      }),
    } as unknown as Response;
    const fetchImpl = scriptedFetch([
      search,
      response402(challenge()),
      responseSettleFailed("auth_entry_expired"),
      responsePaid("expired-retry-ok"),
    ]);
    const payer = createPayer({ config, ledger, signer, fetchImpl });
    await payAndCall({ payer, config, ledger, fetchImpl }, "quote", "1000");
    expect(signer.calls.length).toBeGreaterThanOrEqual(2);
    expect(ledger.remainingFor(ASSET_A)).toBe(1_000_000n - 1000n);
  });
});
