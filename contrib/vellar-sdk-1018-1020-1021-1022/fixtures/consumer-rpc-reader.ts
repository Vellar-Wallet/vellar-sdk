// Positive control for issue #1018: a consumer that DOES import the RPC
// reader. Its bundle must contain @stellar/stellar-sdk, proving the balances
// check can actually detect stellar-sdk when it is present.
import { createBalanceService } from "vellar-sdk/balances";
import { createRpcBalanceReader } from "vellar-sdk/rpc";

export { createBalanceService, createRpcBalanceReader };
