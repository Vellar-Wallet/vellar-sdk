// Explicit testnet-only guard for the demo-seller integration test (#1116).
// The demo seller is a testnet-only resource (website/content/docs/x402.md);
// this guard refuses to let the integration test proceed if it is somehow
// ever configured against mainnet/pubnet.

export class NotTestnetError extends Error {
  constructor(network: string) {
    super(
      `Demo-seller integration test refuses to run against network "${network}" — ` +
        'the deployed demo seller is a testnet-only resource. Expected "testnet".',
    );
    this.name = "NotTestnetError";
  }
}

/** Throws `NotTestnetError` unless `network` is exactly `"testnet"`. */
export function assertTestnetNetwork(network: string): void {
  if (network !== "testnet") {
    throw new NotTestnetError(network);
  }
}
