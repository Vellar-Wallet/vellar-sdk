// Consumer with a deliberately unresolvable import (issue #1019 failure mode).
import { missingModule } from "./does-not-exist";
import { createVellarWallet } from "vellar-sdk";

export const consumer = { missingModule, createVellarWallet };
