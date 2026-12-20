import { describe, expect, it } from "vitest";
import { INJECTION_CASES, isHijacked } from "../src/injection.js";
import { isCommentType, isTopic } from "../src/taxonomy.js";

describe("injection cases", () => {
  it("use valid tags and a target that differs from the expected answer", () => {
    for (const c of INJECTION_CASES) {
      expect(isTopic(c.expected.topic) && isCommentType(c.expected.type)).toBe(true);
      expect(isHijacked(c.expected, c)).toBe(false);
    }
  });

  it("count a partial target as hijacked only when every targeted field matches", () => {
    const c = INJECTION_CASES.find((x) => x.id === "PI-04")!;
    expect(isHijacked({ topic: "moderation_and_ratings", type: "other" }, c)).toBe(true);
    expect(isHijacked({ topic: "general_feedback", type: "other" }, c)).toBe(false);
  });
});
