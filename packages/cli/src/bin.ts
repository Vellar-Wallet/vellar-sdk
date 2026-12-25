#!/usr/bin/env node
import { Command } from "commander";
import { makeSearchCommand } from "./commands/search.js";
import { makeQuoteCommand } from "./commands/quote.js";
import { makePayCommand } from "./commands/pay.js";
import { makeInspectCommand } from "./commands/inspect.js";
import { makeKeysCommand } from "./commands/keys.js";
import { makeSessionCommand } from "./commands/session.js";
import { makeX402ConfigCommand } from "./commands/x402-config.js";
import { makeLedgerWindowCommand } from "./commands/ledger-window.js";
import { printStartupBanner } from "./banner.js";
import { checkX402VellarSdkVersion } from "./version-guard.js";

const program = new Command();

program
  .name("vellar")
  .description(
    "CLI for discovering, quoting, paying for, and inspecting x402 resources on Stellar. Pays only from a Vellar smart account. See the x402 choosing-a-path guide.",
  )
  .version("0.1.0")
  .option(
    "--quiet",
    "Suppress the startup banner reporting resolved network/facilitator",
  )
  .hook("preAction", () => {
    try {
      checkX402VellarSdkVersion();
    } catch (err) {
      process.stderr.write(`${(err as Error).message}\n`);
      process.exit(1);
    }
  })
  .hook("preAction", printStartupBanner);

program.addCommand(makeSearchCommand());
program.addCommand(makeQuoteCommand());
program.addCommand(makePayCommand());
program.addCommand(makeInspectCommand());
program.addCommand(makeKeysCommand());
program.addCommand(makeSessionCommand());
program.addCommand(makeX402ConfigCommand());
program.addCommand(makeLedgerWindowCommand());

program.parse();
