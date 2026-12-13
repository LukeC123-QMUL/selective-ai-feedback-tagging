/** Small, tested statistics used by the evaluation. No external dependencies. */

const Z95_TWO_SIDED = 1.959964;
const Z95_ONE_SIDED = 1.644854;

/** Wilson score interval for a proportion. Better than the normal approximation near 0 or 1. */
export const wilson = (successes: number, n: number, z = Z95_TWO_SIDED) => {
  if (n === 0) return { low: 0, high: 1 };
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
};

/** One-sided 95% lower bound, used for the "accepted accuracy is at least 95%" rule. */
export const lowerBound95 = (successes: number, n: number) => wilson(successes, n, Z95_ONE_SIDED).low;

export interface CalibrationBin {
  from: number;
  to: number;
  count: number;
  meanConfidence: number;
  accuracy: number;
}

/**
 * Reliability bins and expected calibration error (ECE): the count-weighted gap between how
 * confident the model was and how often it was right, across equal-width confidence bins.
 */
export const calibration = (points: { confidence: number; correct: boolean }[], bins = 10) => {
  const out: CalibrationBin[] = [];
  for (let b = 0; b < bins; b += 1) {
    const from = b / bins;
    const to = (b + 1) / bins;
    const inBin = points.filter((p) => p.confidence >= from && (b === bins - 1 ? p.confidence <= to : p.confidence < to));
    if (inBin.length === 0) continue;
    out.push({
      from,
      to,
      count: inBin.length,
      meanConfidence: inBin.reduce((s, p) => s + p.confidence, 0) / inBin.length,
      accuracy: inBin.filter((p) => p.correct).length / inBin.length,
    });
  }
  const ece = out.reduce((s, bin) => s + (bin.count / points.length) * Math.abs(bin.meanConfidence - bin.accuracy), 0);
  return { bins: out, ece };
};
