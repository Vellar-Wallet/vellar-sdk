// Minimal consumer importing only the root vellar-sdk export (issue #1019).
import { createVellarWallet } from "vellar-sdk";

export const walletFactory = createVellarWallet;
