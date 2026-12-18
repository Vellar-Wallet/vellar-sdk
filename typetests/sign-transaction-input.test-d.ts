// Type-level tests for `SignTransactionInput` — compile-time only. Checked by
// `tsc --noEmit -p typetests/tsconfig.json`, which `npm run typecheck` runs.
// A `// @ts-expect-error` directive asserts the statement below it fails to
// compile: if the type ever regresses and the invalid shape becomes legal,
// tsc reports the directive as unused and the typecheck fails.

import type { SignTransactionInput } from "../src/types";

// Happy path — a complete literal with both required fields compiles.
const complete: SignTransactionInput = {
  xdr: "AAAAAgAAAAE...",
  network: "testnet",
};

// Failure mode — `xdr` is required, so omitting it must not compile.
// @ts-expect-error SignTransactionInput.xdr is a required field
const missingXdr: SignTransactionInput = { network: "testnet" };

// Failure mode — `network` is required too.
// @ts-expect-error SignTransactionInput.network is a required field
const missingNetwork: SignTransactionInput = { xdr: "AAAAAgAAAAE..." };

// Failure mode — `xdr` must be a string.
// @ts-expect-error SignTransactionInput.xdr is `string`, not `number`
const wrongTypeXdr: SignTransactionInput = { xdr: 42, network: "testnet" };
