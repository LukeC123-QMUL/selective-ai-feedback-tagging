import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { calibration, lowerBound95, wilson } from "../metrics.js";

/**
 * Uses the tuning set only. Sweeps separate topic and type thresholds for the confidence gate,
 * picks one by a stated rule, and measures calibration of each Decider question.
 * Writes results/tuning-analysis.json.
 *
 *   npm run tune
 */

const results = fileURLToPath(new URL("../../results/", import.meta.url));
const read = <T>(file: string): Map<string, T> =>
  new Map(
    readFileSync(results + file, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .map((row) => [row.id, row]),
  );

interface DeciderRow {
  topic: { value: string; confidence: number; probabilities: Record<string, number> };
  type: { value: string; confidence: number; probabilities: Record<string, number> };
  expected: { topic: string; type: string };
}
interface NovaRow {
  predicted: { topic: string; type: string };
  expected: { topic: string; type: string };
}

const decider = read<DeciderRow>("decider-tuning.jsonl");
const nova = read<NovaRow>("nova-tuning.jsonl");
const ids = [...decider.keys()];
const n = ids.length;

const deciderRight = (r: DeciderRow) => r.topic.value === r.expected.topic && r.type.value === r.expected.type;
const novaRight = (r: NovaRow) => r.predicted.topic === r.expected.topic && r.predicted.type === r.expected.type;
const novaBoth = ids.filter((id) => novaRight(nova.get(id)!)).length;

const grid = [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95];
const sweep = grid.flatMap((topic) =>
  grid.map((type) => {
    const accepted = ids.filter((id) => {
      const r = decider.get(id)!;
      return r.topic.confidence >= topic && r.type.confidence >= type;
    });
    const acceptedRight = accepted.filter((id) => deciderRight(decider.get(id)!)).length;
    const hybridRight = ids.filter((id) =>
      accepted.includes(id) ? deciderRight(decider.get(id)!) : novaRight(nova.get(id)!),
    ).length;
    return {
      topic,
      type,
      coverage: accepted.length / n,
      accepted: accepted.length,
      acceptedRight,
      acceptedAccuracy: accepted.length ? acceptedRight / accepted.length : null,
      hybridAccuracy: hybridRight / n,
    };
  }),
);

/**
 * Selection rule, fixed before looking at the test set: among settings whose accepted accuracy on
 * tuning is at least 95%, take the highest coverage; break ties by the lower thresholds.
 */
const eligible = sweep.filter((s) => s.acceptedAccuracy !== null && s.acceptedAccuracy >= 0.95);
const chosen = [...eligible].sort((a, b) => b.coverage - a.coverage || a.topic + a.type - (b.topic + b.type))[0];

// Calibration uses the top option's probability, which is what "confident" should mean as a
// probability. The Decider's own confidence score rescales it by the number of options.
const calib = (q: "topic" | "type") =>
  calibration(
    ids.map((id) => {
      const r = decider.get(id)!;
      return { confidence: Math.max(...Object.values(r[q].probabilities)), correct: r[q].value === r.expected[q] };
    }),
  );
const topicCalibration = calib("topic");
const typeCalibration = calib("type");

const analysis = {
  set: "tuning",
  comments: n,
  novaBothCorrect: novaBoth / n,
  selectionRule: "highest coverage with accepted accuracy >= 95% on tuning; ties to lower thresholds",
  chosen,
  chosenAcceptedInterval95: chosen ? wilson(chosen.acceptedRight, chosen.accepted) : null,
  chosenAcceptedLowerBound95: chosen ? lowerBound95(chosen.acceptedRight, chosen.accepted) : null,
  calibration: { topic: topicCalibration, type: typeCalibration },
  sweep,
};
writeFileSync(`${results}tuning-analysis.json`, `${JSON.stringify(analysis, null, 1)}\n`);

const pct = (x: number) => `${(100 * x).toFixed(0)}%`;
console.log(`Nova Micro alone: ${pct(novaBoth / n)} both correct`);
console.log("topic\\type " + grid.map((g) => g.toFixed(2).padStart(13)).join(""));
for (const t of grid) {
  console.log(
    t.toFixed(2).padEnd(11) +
      grid
        .map((y) => {
          const s = sweep.find((x) => x.topic === t && x.type === y)!;
          return `${pct(s.coverage)}/${s.acceptedAccuracy === null ? "-" : pct(s.acceptedAccuracy)}`.padStart(13);
        })
        .join(""),
  );
}
console.log("(cells: coverage / accepted accuracy)");
if (chosen) {
  console.log(
    `Chosen: topic >= ${chosen.topic}, type >= ${chosen.type}: coverage ${pct(chosen.coverage)}, ` +
      `accepted ${chosen.acceptedRight}/${chosen.accepted}, hybrid ${pct(chosen.hybridAccuracy)}, ` +
      `one-sided 95% lower bound ${pct(analysis.chosenAcceptedLowerBound95!)}`,
  );
}
for (const [q, c] of [["topic", topicCalibration], ["type", typeCalibration]] as const) {
  console.log(`${q} ECE ${c.ece.toFixed(3)}: ` + c.bins.map((b) => `[${b.from.toFixed(1)}-${b.to.toFixed(1)}] n=${b.count} conf ${b.meanConfidence.toFixed(2)} acc ${b.accuracy.toFixed(2)}`).join("; "));
}
