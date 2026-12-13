import { describe, expect, it } from "vitest";
import { calibration, lowerBound95, wilson } from "../src/metrics.js";

describe("wilson", () => {
  it("matches a published value (Newcombe 1998: 81/263)", () => {
    const { low, high } = wilson(81, 263);
    expect(low).toBeCloseTo(0.2553, 3);
    expect(high).toBeCloseTo(0.3662, 3);
  });

  it("stays inside 0 and 1 at the extremes", () => {
    expect(wilson(0, 10).low).toBeCloseTo(0, 10);
    expect(wilson(10, 10).high).toBeCloseTo(1, 10);
  });
});

describe("lowerBound95", () => {
  it("needs about 59 correct out of 59 to reach 95%, as the handover's rule says", () => {
    expect(lowerBound95(59, 59)).toBeGreaterThan(0.95);
    expect(lowerBound95(40, 40)).toBeLessThan(0.95);
  });
});

describe("calibration", () => {
  it("measures the gap between confidence and accuracy", () => {
    // Confidence 0.85, 7 of 8 correct (0.875): gap 0.025
    const points = Array.from({ length: 8 }, (_, i) => ({ confidence: 0.85, correct: i < 7 }));
    expect(calibration(points).ece).toBeCloseTo(0.025, 3);
  });

  it("puts confidence 1.0 in the top bin", () => {
    expect(calibration([{ confidence: 1, correct: true }]).bins[0]?.from).toBeCloseTo(0.9);
  });
});
