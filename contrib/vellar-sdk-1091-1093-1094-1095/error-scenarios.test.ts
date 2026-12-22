import { describe, expect, it } from "vitest";
import { ERROR_SCENARIOS } from "./fixtures/error-scenarios";

describe("every error scenario reproduces its documented outcome", () => {
  it.each(ERROR_SCENARIOS.map((s) => [s.id, s] as const))("%s", async (_id, scenario) => {
    let thrown: unknown;
    try {
      await scenario.trigger();
    } catch (err) {
      thrown = err;
    }
    if (scenario.expected === null) {
      expect(thrown).toBeUndefined();
    } else {
      expect(thrown).toBeInstanceOf(scenario.expected);
      expect((thrown as Error).name).toBe(scenario.expected.name);
    }
  });
});
