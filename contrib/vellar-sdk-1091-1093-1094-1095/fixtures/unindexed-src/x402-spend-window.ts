// Test fixture for #1095: a deliberately unindexed error class in a family-named
// file. error-index.test.ts scans this directory next to the real src and
// requires the check to report X402SpendWindowExpiredError as unindexed.

export class X402SpendWindowExpiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "X402SpendWindowExpiredError";
  }
}
