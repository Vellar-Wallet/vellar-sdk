// Type-level tests for `CreateWalletInput` — compile-time only. Checked by
// `tsc --noEmit -p typetests/tsconfig.json`, which `npm run typecheck` runs.
// A `// @ts-expect-error` directive asserts the statement below it fails to
// compile: if the type ever regresses and the invalid shape becomes legal,
// tsc reports the directive as unused and the typecheck fails.

import type { CreateWalletInput } from "../src/types";

// Happy path — `username` is optional, so omitting it entirely compiles.
const withoutUsername: CreateWalletInput = { network: "testnet" };

// Happy path — `username` accepts a string.
const withStringUsername: CreateWalletInput = {
  username: "alice",
  network: "testnet",
};

// Failure mode — `username` is `string | undefined`, so a number must not compile.
// @ts-expect-error CreateWalletInput.username is `string | undefined`, not `number`
const withNumberUsername: CreateWalletInput = { username: 42, network: "testnet" };

// Failure mode — same, for other non-string primitives.
// @ts-expect-error CreateWalletInput.username is `string | undefined`, not `boolean`
const withBooleanUsername: CreateWalletInput = {
  username: true,
  network: "testnet",
};
