// Minimal consumer of vellar-sdk/rpc alone (issue #1025).
import { createRpcBalanceReader } from "vellar-sdk/rpc";

export const balanceReaderFactory = createRpcBalanceReader;
