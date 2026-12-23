import { describe, expect, it, vi } from "vitest";
import { InvalidRecipientError } from "../../src/payments-client";
import { InvalidAmountError } from "../../src/payments";
import { RECIPIENT, USDC, WALLET_C_ADDRESS, createMockBackend, createMockKit, createMockSac } from "./fakes";
import { fixedDelayPrompt, formatReview, runCustomReviewExample, type ReviewPrompt } from "./custom-review";

describe("custom review UI on preparePayment + confirm, end to end (#1097)", () => {
  it("approve: shows the review, then signs and submits once", async () => {
    const prompt = fixedDelayPrompt("approve");
    const { result, kitCalls, submitted } = await runCustomReviewExample({ prompt });

    expect(result.status).toBe("confirmed");
    if (result.status !== "confirmed") throw new Error("unreachable");
    expect(result.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(prompt.shown).toEqual([
      ["Send 1.25 USDC", `From ${WALLET_C_ADDRESS}`, `To   ${RECIPIENT}`, "On   testnet"].join("\n"),
    ]);
    expect(kitCalls).toEqual(["kit.sign"]);
    expect(submitted).toHaveLength(1);
  });

  it("cancel: returns a cancelled result and never signs or submits", async () => {
    const { result, kitCalls, submitted, transfers } = await runCustomReviewExample({ decision: "cancel" });

    expect(result).toEqual({
      status: "cancelled",
      review: { from: WALLET_C_ADDRESS, to: RECIPIENT, token: USDC, amount: 12_500_000n, network: "testnet" },
    });
    expect(transfers).toHaveLength(1);
    expect(kitCalls).toEqual([]);
    expect(submitted).toEqual([]);
  });

  it("signs only after the prompt resolves", async () => {
    const kit = createMockKit();
    let release!: (d: "approve") => void;
    const prompt: ReviewPrompt = () => new Promise((resolve) => (release = resolve));
    const run = runCustomReviewExample({ prompt, kit });

    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    expect(kit.calls).toEqual([]);
    release("approve");
    await run;
    expect(kit.calls).toEqual(["kit.sign"]);
  });
});

describe("custom review failure modes (#1097)", () => {
  it("never shows the review when the recipient is invalid", async () => {
    const prompt = vi.fn<ReviewPrompt>();
    await expect(runCustomReviewExample({ prompt, to: "nope" })).rejects.toBeInstanceOf(InvalidRecipientError);
    expect(prompt).not.toHaveBeenCalled();
  });

  it("never shows the review for a zero amount", async () => {
    const prompt = vi.fn<ReviewPrompt>();
    await expect(runCustomReviewExample({ prompt, amount: 0n })).rejects.toBeInstanceOf(InvalidAmountError);
    expect(prompt).not.toHaveBeenCalled();
  });

  it("never shows the review when simulation fails", async () => {
    const prompt = vi.fn<ReviewPrompt>();
    const sac = createMockSac({ simulationError: new Error("simulation failed: insufficient balance") });
    await expect(runCustomReviewExample({ prompt, sac })).rejects.toThrow(/insufficient balance/);
    expect(prompt).not.toHaveBeenCalled();
  });

  it("treats a prompt that throws as no approval", async () => {
    const kit = createMockKit();
    const prompt: ReviewPrompt = async () => {
      throw new Error("review screen closed");
    };
    await expect(runCustomReviewExample({ prompt, kit })).rejects.toThrow("review screen closed");
    expect(kit.calls).toEqual([]);
  });

  it("treats an unknown decision as no approval", async () => {
    const kit = createMockKit();
    const prompt = (async () => "maybe") as unknown as ReviewPrompt;
    await expect(runCustomReviewExample({ prompt, kit })).rejects.toThrow(/expected "approve" or "cancel"/);
    expect(kit.calls).toEqual([]);
  });

  it("propagates a passkey prompt dismissed after approval", async () => {
    const backend = createMockBackend();
    await expect(
      runCustomReviewExample({ kit: createMockKit({ signError: new Error("NotAllowedError") }), backend }),
    ).rejects.toThrow("NotAllowedError");
    expect(backend.submitted).toEqual([]);
  });

  it("propagates a submission failure after approval", async () => {
    await expect(
      runCustomReviewExample({ backend: createMockBackend({ submitError: new Error("relayer 503") }) }),
    ).rejects.toThrow("relayer 503");
  });
});

describe("formatReview", () => {
  it("formats base units with the token's decimals, without floating point", () => {
    const text = formatReview({
      from: WALLET_C_ADDRESS,
      to: RECIPIENT,
      token: USDC,
      amount: 90_071_992_547_409_930_001n,
      network: "testnet",
    });
    expect(text.split("\n")[0]).toBe("Send 9007199254740.9930001 USDC");
  });
});
