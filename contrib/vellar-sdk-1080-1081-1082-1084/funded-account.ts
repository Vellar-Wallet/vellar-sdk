// Funded-account validation for simulationSourceAccount (#1081, building on #958).
//
// x402.md: simulationSourceAccount must be a funded classic G-account that is
// NOT the payer. An unfunded one is only discovered when the first simulation
// fails, which for the unattended MCP payer means the first real payment. This
// module answers "does this account exist on the ledger?" up front.
//
// #958 tracks the SDK-level helper. It is not on `dev` yet, so this is a minimal
// implementation of the same contract, kept small enough to be replaced by the
// SDK export once it lands.
//
// An account exists on Stellar only once it has been funded with at least the
// base reserve, so "has a ledger entry" and "is funded" are the same question.
// The lookup uses getLedgerEntries rather than rpc.Server.getAccount, because
// getAccount turns EVERY failure, an unreachable RPC included, into
// "Account not found". That would report an RPC outage as an unfunded account
// and send the operator to fund an account that is fine.

import { Keypair, rpc, StrKey, xdr } from "@stellar/stellar-sdk";
import { VellarError } from "./vellar-error";

/** Answers whether an account has a ledger entry. Throws only when it cannot tell. */
export type AccountLookup = (address: string) => Promise<{ exists: boolean }>;

/** The configured simulationSourceAccount is not usable as configured. Fix the config. */
export class InvalidSimulationSourceError extends VellarError {
  constructor(
    message: string,
    readonly account: string,
  ) {
    super("X402_SIMULATION_SOURCE_INVALID", message);
  }
}

/** The simulationSourceAccount has no ledger entry: it was never funded, or was merged away. */
export class UnfundedSimulationSourceError extends VellarError {
  constructor(
    readonly account: string,
    readonly network: string,
  ) {
    super(
      "X402_SIMULATION_SOURCE_UNFUNDED",
      `simulationSourceAccount ${account} does not exist on ${network}, so it cannot be the ` +
        "source of a simulation and every payment would fail. Fund it with at least the base " +
        "reserve (1 XLM)" +
        (network === "testnet"
          ? ` — e.g. curl "https://friendbot.stellar.org/?addr=${account}" — `
          : " ") +
        "and restart.",
    );
  }
}

/** The funding check could not reach a verdict (RPC unreachable or erroring). Not a statement about the account. */
export class SimulationSourceCheckFailedError extends VellarError {
  constructor(
    readonly account: string,
    readonly reason: string,
  ) {
    super(
      "X402_SIMULATION_SOURCE_CHECK_FAILED",
      `Could not check whether simulationSourceAccount ${account} is funded: ${reason}. ` +
        "This is an RPC problem, not a finding about the account. Check VELLAR_X402_RPC_URL " +
        "and retry.",
    );
  }
}

/** Default lookup: one getLedgerEntries call against Soroban RPC. */
export function rpcAccountLookup(
  rpcUrl: string,
  options: { allowHttp?: boolean } = {},
): AccountLookup {
  const server = new rpc.Server(rpcUrl, { allowHttp: options.allowHttp ?? false });
  return async (address) => {
    const key = xdr.LedgerKey.account(
      new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrPublicKey() }),
    );
    const { entries } = await server.getLedgerEntries(key);
    return { exists: entries.length > 0 };
  };
}

export interface SimulationSourceCheck {
  /** The configured simulationSourceAccount. */
  account: string;
  /** Every address the payer pays FROM (its G-key and, on the smart-account path, its C-wallet). */
  payerAddresses: readonly string[];
  network: string;
  lookup: AccountLookup;
}

/**
 * Throws InvalidSimulationSourceError (bad shape, or the payer itself),
 * UnfundedSimulationSourceError (no ledger entry), or
 * SimulationSourceCheckFailedError (no verdict). Resolves only when the account
 * is a distinct, existing classic account.
 */
export async function assertFundedSimulationSource(check: SimulationSourceCheck): Promise<void> {
  const { account } = check;

  if (!StrKey.isValidEd25519PublicKey(account)) {
    throw new InvalidSimulationSourceError(
      `simulationSourceAccount must be a classic G-account, got ${JSON.stringify(account)}` +
        (StrKey.isValidContract(account)
          ? " — that is a contract (C…) address; a smart account cannot be a transaction source."
          : "."),
      account,
    );
  }
  if (check.payerAddresses.includes(account)) {
    throw new InvalidSimulationSourceError(
      `simulationSourceAccount ${account} is the payer itself. x402.md requires a different, ` +
        "funded account: using the payer as the simulation source changes the auth entries the " +
        "simulation produces. Configure a separate funded G-account.",
      account,
    );
  }

  let exists: boolean;
  try {
    ({ exists } = await check.lookup(account));
  } catch (err) {
    throw new SimulationSourceCheckFailedError(
      account,
      err instanceof Error ? err.message : String(err),
    );
  }
  if (!exists) throw new UnfundedSimulationSourceError(account, check.network);
}
