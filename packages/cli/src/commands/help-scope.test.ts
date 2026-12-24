import { describe, expect, it } from "vitest";
import { makePayCommand } from "./pay.js";
import { makeQuoteCommand } from "./quote.js";
import { makeSearchCommand } from "./search.js";
import { makeX402ConfigCommand } from "./x402-config.js";
import { makeLedgerWindowCommand } from "./ledger-window.js";

const CLASSIC = /classic[- ]keypair|buyer-classic|classic G-keypair path is supported/i;

function helpOf(cmd: { helpInformation: () => string; description: () => string }) {
  return `${cmd.description()}\n${cmd.helpInformation()}`;
}

describe("CLI help never implies classic-keypair x402 support", () => {
  it("pay and other x402 command help stay on the smart-account path", () => {
    const texts = [
      helpOf(makePayCommand()),
      helpOf(makeQuoteCommand()),
      helpOf(makeSearchCommand()),
      helpOf(makeX402ConfigCommand()),
      helpOf(makeLedgerWindowCommand()),
    ];
    for (const text of texts) {
      expect(text).not.toMatch(CLASSIC);
    }
    expect(helpOf(makePayCommand())).toMatch(/smart account/i);
    expect(helpOf(makePayCommand())).toMatch(/choosing-a-path|decision guide/i);
  });
});
