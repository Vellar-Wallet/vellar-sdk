#!/usr/bin/env node
// Entry point: read config, build everything once, serve stdio.
//
// Startup order matters. The secret is registered with the redactor BEFORE any
// other component exists, so there is no window in which a failure could print
// it. Config errors exit non-zero with an actionable message on stderr — never
// on stdout, which belongs to the MCP transport.

import { loadConfig } from "./config.js";
import { loadGatewayConfig } from "./gateway-config.js";
import { createGatewayRail, createRoutingPayer, loadGatewaySession, mergeLedgers } from "./gateway.js";
import { createSpendLedger } from "./ledger.js";
import { formatError, log, registerSecret } from "./output.js";
import { createPayer, type Payer } from "./payer.js";
import { createMcpServer, startStdio } from "./server.js";
import { createOfficialSigner, createSmartAccountSigner } from "./signer.js";
import { checkX402VellarSdkVersion } from "./version-guard.js";

async function main(): Promise<void> {
  // Before anything else: a resolved vellar-sdk below the 0.4.0 x402 floor
  // cannot serve these tools, so refuse at startup with a clear message
  // rather than failing on the first payment with a missing-export error.
  checkX402VellarSdkVersion();

  const config = loadConfig();

  // First thing after parsing: nothing emitted from here on can carry it.
  registerSecret(config.secret);

  const ledger = createSpendLedger(config.ceilings);
  // Built once: the key is derived a single time, and a malformed secret fails
  // here rather than at the first payment. A configured wallet selects the
  // smart-account path, where the spending limit is enforced on-chain.
  const smartAccount = config.walletAddress !== undefined;
  const signer = smartAccount ? createSmartAccountSigner(config) : createOfficialSigner(config);
  const stellarPayer = createPayer({ config, ledger, signer });

  // Optional second rail: Circle Gateway (USDC on an EVM chain such as Arc). Off
  // unless VELLAR_X402_GATEWAY_KEY(_FILE) is set; with it off nothing below runs
  // and the Stellar payer is used directly, exactly as before.
  const gatewayConfig = loadGatewayConfig();
  let payer: Payer = stellarPayer;
  let serverLedger = ledger;
  if (gatewayConfig) {
    // Registered before anything can fail or log, same as the Stellar secret.
    registerSecret(gatewayConfig.privateKey);
    const session = await loadGatewaySession(gatewayConfig);
    const rail = createGatewayRail({ config, gateway: gatewayConfig, session });
    payer = createRoutingPayer({ stellar: stellarPayer, gateway: rail, config });
    serverLedger = mergeLedgers(ledger, rail.ledger, session.usdc);
    log("info", "circle gateway rail enabled", {
      chain: gatewayConfig.chain,
      network: session.network,
      payer: session.address,
      ceiling: gatewayConfig.ceiling.toString(),
      // Stated at startup, like the Stellar spend limit, because it is the
      // difference between a limit a compromised agent can escape and one it
      // cannot. Gateway needs an EOA, so there is no on-chain policy behind it.
      spendLimit: "process-only (Gateway requires an EOA; no on-chain policy)",
    });
  }

  log("info", "vellar x402 payer ready", {
    network: config.network,
    payer: signer.address,
    assets: config.allowedAssets.length,
    // Stated at startup because it is the difference between a limit a
    // compromised agent can escape and one it cannot.
    spendLimit: smartAccount ? "chain-enforced (smart account policy)" : "process-only (hot wallet)",
    ...(smartAccount ? { policies: config.policies.length } : {}),
  });

  await startStdio(createMcpServer({ payer, config, ledger: serverLedger }));
}

main().catch((err) => {
  // formatError strips stacks and redacts; a config failure must not echo the key.
  process.stderr.write(`vellar-mcp-x402-payer failed to start: ${formatError(err)}\n`);
  process.exit(1);
});
