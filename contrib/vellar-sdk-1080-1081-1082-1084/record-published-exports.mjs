// Re-records fixtures/published-vellar-sdk-exports.json (#1082).
//
//   mkdir -p /tmp/vsdk && cd /tmp/vsdk
//   for v in 0.4.0 0.5.0 0.6.0 0.6.1 0.6.2; do
//     npm pack vellar-sdk@$v && mkdir -p $v && tar -xzf vellar-sdk-$v.tgz -C $v
//   done
//   node contrib/vellar-sdk-1080-1081-1082-1084/record-published-exports.mjs /tmp/vsdk \
//     contrib/vellar-sdk-1080-1081-1082-1084/fixtures/published-vellar-sdk-exports.json
//
// Only reads each tarball's package.json `exports` and the .d.ts files it
// names; nothing from the tarballs is executed. Keep `req` equal to what
// payer-sdk-version.test.ts scans from the payer's imports (the test fails
// when they differ), and add a version to `versions` when one is published.

import { readFileSync, existsSync, writeFileSync } from "node:fs";
const [root, out] = process.argv.slice(2);
const req = {
  ".": ["createSessionKeySigner", "assertAuthEntryInvocation", "ExpectedInvocation", "SmartAccountX402Signer"],
  "./x402-guards": ["classifySettlement","decodePaymentRequired","decodeSettleResponseHeader","extractRejectionReason","isRetryableSettleFailure","parseAmount","selectRequirements","PaymentRequired","NoUsablePaymentOptionError","DisallowedAssetError","InvalidRequirementsError","MaxAmountExceededError","PaymentRejectedError"],
  "./x402-untrusted": ["renderUntrusted","sanitizeMetadata","sanitizeUntrusted","terminatorOf","SanitizeOptions"],
  "./log-level": ["shouldLog"],
};
const versions = {};
for (const v of ["0.4.0","0.5.0","0.6.0","0.6.1","0.6.2"]) {
  const pkg = JSON.parse(readFileSync(`${root}/${v}/package/package.json`,"utf8"));
  const subpaths = Object.keys(pkg.exports ?? {});
  const present = {};
  for (const [sp, syms] of Object.entries(req)) {
    if (!subpaths.includes(sp)) { present[sp] = null; continue; }
    const tgt = pkg.exports[sp].import?.types ?? pkg.exports[sp].types;
    const f = `${root}/${v}/package/${tgt}`;
    const dts = existsSync(f) ? readFileSync(f,"utf8") : "";
    present[sp] = syms.filter((s) => new RegExp(`\\b${s}\\b`).test(dts));
  }
  versions[v] = { subpaths, present };
}
writeFileSync(out, JSON.stringify({ recordedFrom: "npm pack vellar-sdk@<version>, dist .d.ts of each exports entry", required: req, versions }, null, 2) + "\n");
