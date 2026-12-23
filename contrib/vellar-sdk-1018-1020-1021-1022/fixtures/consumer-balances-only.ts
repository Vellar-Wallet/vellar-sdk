// Minimal consumer of vellar-sdk/balances alone (issue #1018). The namespace
// re-export keeps EVERY export of the subpath in the bundle, so tree-shaking
// cannot hide a heavy import that a future change adds to balances.ts.
export * from "vellar-sdk/balances";
