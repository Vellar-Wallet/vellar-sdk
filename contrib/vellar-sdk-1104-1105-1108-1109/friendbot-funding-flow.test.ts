import { afterEach, describe, expect, it, vi } from "vitest";
import { fundFreshAccount, x402ConfigSnippet } from "./friendbot-funding-flow";

describe("fundFreshAccount (#1104)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("funds a fresh keypair against a mocked Friendbot response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ account_id: "GFUNDED" }), { status: 200 }),
      ),
    );

    const account = await fundFreshAccount();

    expect(account.publicKey).toMatch(/^G[A-Z2-7]{55}$/);
    expect(account.secretKey).toMatch(/^S[A-Z2-7]{55}$/);
    expect(fetch).toHaveBeenCalledTimes(1);
    const calledUrl = (fetch as ReturnType<typeof vi.fn>).mock.calls[0]![0] as string;
    expect(calledUrl).toContain(account.publicKey);
  });

  it("propagates a Friendbot failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "createAccountAlreadyExist" }), { status: 400 }),
      ),
    );

    await expect(fundFreshAccount()).rejects.toThrow("createAccountAlreadyExist");
  });

  it("builds an x402 config snippet with the funded address as simulationSourceAccount", () => {
    const snippet = x402ConfigSnippet({ publicKey: "GFUNDED", secretKey: "SFAKE" });

    expect(snippet).toContain('simulationSourceAccount: "GFUNDED"');
    expect(snippet).not.toContain("SFAKE");
  });
});
