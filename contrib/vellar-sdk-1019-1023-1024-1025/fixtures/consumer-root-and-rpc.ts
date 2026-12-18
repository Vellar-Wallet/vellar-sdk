// Negative-control consumer for issue #1019: root export PLUS vellar-sdk/rpc.
import { createVellarWallet } from "vellar-sdk";
import { createRpcBalanceReader } from "vellar-sdk/rpc";

export const walletFactory = createVellarWallet;
export const balanceReaderFactory = createRpcBalanceReader;
