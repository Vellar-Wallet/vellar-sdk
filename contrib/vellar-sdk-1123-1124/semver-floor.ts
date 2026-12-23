// Minimal semver helpers: just enough to compare two version strings and to
// extract the lowest version a simple dependency range permits (^x.y.z,
// ~x.y.z, >=x.y.z, =x.y.z, or a bare x.y.z). Not a general semver engine —
// this repo has no `semver` dependency, and every real range in this
// workspace (see dependency-floor-check.ts) is one of these simple forms.
// Anything more complex (OR ranges, `*`, `x` wildcards, pre-release tags)
// throws `UnsupportedRangeError` rather than silently guessing.

export interface SemverParts {
  major: number;
  minor: number;
  patch: number;
}

export class UnsupportedRangeError extends Error {
  constructor(range: string) {
    super(`Unsupported semver range "${range}" — only ^, ~, >=, =, and a bare version are handled.`);
    this.name = "UnsupportedRangeError";
  }
}

const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;

export function parseSemver(version: string): SemverParts {
  const match = VERSION_PATTERN.exec(version.trim());
  if (!match) {
    throw new UnsupportedRangeError(version);
  }
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

/** -1 if a < b, 0 if equal, 1 if a > b. */
export function compareSemver(a: SemverParts, b: SemverParts): -1 | 0 | 1 {
  for (const key of ["major", "minor", "patch"] as const) {
    if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
  }
  return 0;
}

/**
 * Returns the lowest version string a simple range permits. For `^`/`~`/`>=`
 * ranges this is just the version after the operator (the floor); for `=`/a
 * bare version it is that exact version.
 */
export function rangeFloor(range: string): string {
  const trimmed = range.trim();
  const match = /^(\^|~|>=|=)?(\d+\.\d+\.\d+)$/.exec(trimmed);
  if (!match) {
    throw new UnsupportedRangeError(range);
  }
  return match[2];
}

/** True if every version `range` permits is >= `minimumVersion`. */
export function rangeSatisfiesMinimum(range: string, minimumVersion: string): boolean {
  const floor = parseSemver(rangeFloor(range));
  const minimum = parseSemver(minimumVersion);
  return compareSemver(floor, minimum) >= 0;
}
