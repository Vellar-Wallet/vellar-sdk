import { describe, expect, it } from "vitest";
import { MAINNET } from "../../../src/config";
import { MAINNET_CAIP2, MAINNET_NETWORK_PASSPHRASE } from "./mainnet-network-info";

describe("mainnet network info", () => {
  it("exposes the canonical mainnet passphrase from src/config", () => {
    expect(MAINNET.networkPassphrase).toBe("Public Global Stellar Network ; September 2015");
  });

  it("keeps its reproduced passphrase literal in sync with the real MAINNET constant (#862)", () => {
    expect(MAINNET_NETWORK_PASSPHRASE).toBe(MAINNET.networkPassphrase);
  });

  it("exposes the stellar:pubnet CAIP-2 identifier", () => {
    expect(MAINNET_CAIP2).toBe("stellar:pubnet");
  });
});
