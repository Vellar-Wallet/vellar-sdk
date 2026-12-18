// Minimal consumer of the root export plus vellar-sdk/balances (issue #1025).
import { createVellarWallet } from "vellar-sdk";
import { formatTokenAmount } from "vellar-sdk/balances";

export const walletFactory = createVellarWallet;
export const format = formatTokenAmount;
