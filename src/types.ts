// Core domain types for the Vellar wallet SDK. Self-contained — the SDK carries
// its own copy so it installs with no workspace/monorepo dependency.

export type Network = "testnet" | "mainnet";

// --- Passkey wallet ---

export interface WalletSession {
  accountId: string;
  network: Network;
  connected: boolean;
  authMethod: "passkey";
  createdAt: string;
  lastActiveAt: string;
  /** Server-side session record id — lets a UI mark "this device". */
  serverSessionId?: string;
  /**
   * The passkey's base64url credential id: lets a fresh page resume the kit
   * connection without a WebAuthn prompt (connectWallet({ keyId }) skips the
   * discovery ceremony). Public data.
   */
  keyId?: string;
}

export interface CreateWalletInput {
  username?: string;
  network: Network;
}

/**
 * Input for signing a transaction. Unlike `CreateWalletInput` (whose
 * `username` is optional), **both fields here are required**: `xdr` is the
 * transaction to sign and `network` names the target network — neither may be
 * omitted.
 */
export interface SignTransactionInput {
  /** The transaction XDR to sign. Required. */
  xdr: string;
  /** The Stellar network the transaction targets. Required. */
  network: Network;
}

// --- Smart Account Policy Builder ---

export interface PolicyDefinition {
  version: string;
  type: string;
  owners: string[];
  threshold?: number;
  spendingLimits?: {
    dailyXlm?: string;
    perTxXlm?: string;
  };
  allowlistedContracts?: string[];
  timelocks?: {
    adminActionDelaySeconds?: number;
  };
}
