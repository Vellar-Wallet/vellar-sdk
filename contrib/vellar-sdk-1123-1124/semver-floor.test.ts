import { describe, expect, it } from "vitest";
import {
  compareSemver,
  parseSemver,
  rangeFloor,
  rangeSatisfiesMinimum,
  UnsupportedRangeError,
} from "./semver-floor.js";

describe("parseSemver / compareSemver", () => {
  it("parses a plain version", () => {
    expect(parseSemver("1.2.3")).toEqual({ major: 1, minor: 2, patch: 3 });
  });

  it("compares by major, then minor, then patch", () => {
    expect(compareSemver(parseSemver("1.0.0"), parseSemver("2.0.0"))).toBe(-1);
    expect(compareSemver(parseSemver("2.0.0"), parseSemver("1.0.0"))).toBe(1);
    expect(compareSemver(parseSemver("1.5.0"), parseSemver("1.4.9"))).toBe(1);
    expect(compareSemver(parseSemver("1.4.9"), parseSemver("1.4.9"))).toBe(0);
  });

  it("throws UnsupportedRangeError on malformed input", () => {
    expect(() => parseSemver("latest")).toThrow(UnsupportedRangeError);
  });
});

describe("rangeFloor", () => {
  it.each([
    ["^0.6.2", "0.6.2"],
    ["~0.6.1", "0.6.1"],
    [">=0.4.0", "0.4.0"],
    ["=0.5.0", "0.5.0"],
    ["0.5.0", "0.5.0"],
  ])("extracts the floor of %s as %s", (range, expected) => {
    expect(rangeFloor(range)).toBe(expected);
  });

  it("throws UnsupportedRangeError on an OR range or wildcard", () => {
    expect(() => rangeFloor("^0.6.2 || ^1.0.0")).toThrow(UnsupportedRangeError);
    expect(() => rangeFloor("*")).toThrow(UnsupportedRangeError);
  });
});

describe("rangeSatisfiesMinimum (#1123)", () => {
  it("accepts a range whose floor is above the minimum", () => {
    expect(rangeSatisfiesMinimum("^0.6.2", "0.4.0")).toBe(true);
  });

  it("accepts a range whose floor exactly equals the minimum", () => {
    expect(rangeSatisfiesMinimum("^0.4.0", "0.4.0")).toBe(true);
  });

  it("rejects a range whose floor is below the minimum", () => {
    expect(rangeSatisfiesMinimum("^0.3.9", "0.4.0")).toBe(false);
  });

  it("rejects a range that could resolve to a pre-x402 version even if the declared minor looks close", () => {
    expect(rangeSatisfiesMinimum("^0.3.99", "0.4.0")).toBe(false);
  });
});
