import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as vega from "vega";
import * as vegaLite from "vega-lite";
import { loadComments } from "../dataset.js";
import { bootstrap, calibration, lowerBound95, pairedDifference, wilson } from "../metrics.js";
import { NOVA_MICRO_PRICE } from "../nova.js";
import { TOPIC_IDS, TYPE_IDS, type CommentType, type Topic } from "../taxonomy.js";

/**
 * The one-off test-set evaluation. Thresholds come from results/tuning-analysis.json and are not
 * changed here. Writes results/test-evaluation.json, results/test-evaluation.md and charts/*.svg.
 *
 *   npm run evaluate
 */

const root = fileURLToPath(new URL("../../", import.meta.url));
const results = `${root}results/`;
const charts = `${root}charts/`;
mkdirSync(charts, { recursive: true });

const readJsonl = <T>(file: string): Map<string, T> =>
  new Map(readFileSync(results + file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.id, r]));

interface DeciderRow {
  topic: { value: string; confidence: number; probabilities: Record<string, number> };
  type: { value: string; confidence: number; probabilities: Record<string, number> };
  latencyMs: number;
}
interface NovaRow {
  predicted: { topic: string; type: string };
  input_tokens: number;
  output_tokens: number;
  latency_ms: number;
}

const tuning = JSON.parse(readFileSync(`${results}tuning-analysis.json`, "utf8"));
const threshold = { topic: tuning.chosen.topic as number, type: tuning.chosen.type as number };

const comments = loadComments("test");
const decider = readJsonl<DeciderRow>("decider-test.jsonl");
const nova = readJsonl<NovaRow>("nova-test.jsonl");
// Second experiment, prompted by the first result: GPT 6.2 Sol as a frontier fallback.
const gpt = readJsonl<NovaRow>("gpt-test.jsonl");
// Standard tier, US East (N. Virginia), USD per 1M tokens. Source: https://aws.amazon.com/bedrock/pricing/ (checked 18 December 2026).
const GPT_PRICE_PER_1M = { input: 2.0, output: 10.0 };
if (comments.some((c) => !decider.has(c.id) || !nova.has(c.id) || !gpt.has(c.id))) throw new Error("Missing results for some test comments");

const rows = comments.map((c) => {
  const d = decider.get(c.id)!;
  const v = nova.get(c.id)!;
  const g = gpt.get(c.id)!;
  const accepted = d.topic.confidence >= threshold.topic && d.type.confidence >= threshold.type;
  const deciderRight = d.topic.value === c.expected.topic && d.type.value === c.expected.type;
  const novaRight = v.predicted.topic === c.expected.topic && v.predicted.type === c.expected.type;
  const gptRight = g.predicted.topic === c.expected.topic && g.predicted.type === c.expected.type;
  return { id: c.id, expected: c.expected, style: c.style, accepted, deciderRight, novaRight, hybridRight: accepted ? deciderRight : novaRight, gptRight, hybridGptRight: accepted ? deciderRight : gptRight, d, v, g };
});
const n = rows.length;

/*
 * Reweighting to the real mix. Shares come from a random 200 of the real HoN comments, labelled on
 * 12 November 2026 (dataset/design/scenario-matrix.md). Step 1 weights by type; step 2 weights
 * non-bugs by topic. Bugs are too rare in the real sample to split by topic.
 */
const REAL_TYPE_SHARE: Record<CommentType, number> = { bug: 0.02, feature_request: 0.25, other: 0.73 };
const REAL_TOPIC_SHARE_OF_NON_BUGS: Record<Topic, number> = {
  general_feedback: 0.56, review_requirements: 0.13, usability: 0.1, moderation_and_ratings: 0.09,
  data_accuracy: 0.05, discovery: 0.03, ai_content: 0.03, account_access: 0.02, site_reliability: 0,
};
const share = <K extends string>(keys: readonly K[], of: (r: (typeof rows)[number]) => K, subset = rows) =>
  Object.fromEntries(keys.map((k) => [k, subset.filter((r) => of(r) === k).length / subset.length])) as Record<K, number>;
const setTypeShare = share(TYPE_IDS, (r) => r.expected.type);
const nonBugs = rows.filter((r) => r.expected.type !== "bug");
const setTopicShareOfNonBugs = share(TOPIC_IDS, (r) => r.expected.topic, nonBugs);
const rawWeight = (r: (typeof rows)[number]) => {
  const typeWeight = REAL_TYPE_SHARE[r.expected.type] / setTypeShare[r.expected.type];
  if (r.expected.type === "bug") return typeWeight;
  return typeWeight * (REAL_TOPIC_SHARE_OF_NON_BUGS[r.expected.topic] / setTopicShareOfNonBugs[r.expected.topic]);
};
const totalRaw = rows.reduce((s, r) => s + rawWeight(r), 0);
const weight = new Map(rows.map((r) => [r.id, (rawWeight(r) * n) / totalRaw]));
const weighted = (subset: typeof rows, pick: (r: (typeof rows)[number]) => boolean) => {
  const total = subset.reduce((s, r) => s + weight.get(r.id)!, 0);
  return total === 0 ? null : subset.reduce((s, r) => s + (pick(r) ? weight.get(r.id)! : 0), 0) / total;
};

const prop = (subset: typeof rows, pick: (r: (typeof rows)[number]) => boolean) => {
  const k = subset.filter(pick).length;
  return { k, n: subset.length, value: subset.length ? k / subset.length : null, ...wilson(k, subset.length) };
};

const accepted = rows.filter((r) => r.accepted);
const acceptedRight = accepted.filter((r) => r.deciderRight).length;
const diff = pairedDifference(rows.map((r) => r.hybridRight), rows.map((r) => r.novaRight));
const acceptedOnNova = accepted.filter((r) => r.novaRight).length;

const calib = (q: "topic" | "type") => {
  const points = rows.map((r) => ({ confidence: Math.max(...Object.values(r.d[q].probabilities)), correct: r.d[q].value === r.expected[q] }));
  return { ...calibration(points), eceInterval95: bootstrap(points, (s) => calibration(s).ece) };
};

const novaTokens = rows.reduce((s, r) => ({ input: s.input + r.v.input_tokens, output: s.output + r.v.output_tokens }), { input: 0, output: 0 });
const novaCostPerComment = (novaTokens.input / n / 1000) * NOVA_MICRO_PRICE.inputPer1k + (novaTokens.output / n / 1000) * NOVA_MICRO_PRICE.outputPer1k;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

const evaluation = {
  set: "test",
  comments: n,
  thresholds: threshold,
  thresholdsSource: "results/tuning-analysis.json (chosen on the tuning set before this run)",
  bothCorrect: {
    novaOnly: prop(rows, (r) => r.novaRight),
    deciderOnly: prop(rows, (r) => r.deciderRight),
    hybrid: prop(rows, (r) => r.hybridRight),
  },
  perQuestion: {
    nova: { topic: prop(rows, (r) => r.v.predicted.topic === r.expected.topic), type: prop(rows, (r) => r.v.predicted.type === r.expected.type) },
    decider: { topic: prop(rows, (r) => r.d.topic.value === r.expected.topic), type: prop(rows, (r) => r.d.type.value === r.expected.type) },
  },
  coverage: {
    overall: prop(rows, (r) => r.accepted),
    byType: Object.fromEntries(TYPE_IDS.map((t) => [t, prop(rows.filter((r) => r.expected.type === t), (r) => r.accepted)])),
    target: 0.25,
  },
  accepted: {
    deciderCorrect: prop(accepted, (r) => r.deciderRight),
    novaCorrectOnSameComments: prop(accepted, (r) => r.novaRight),
    oneSidedLowerBound95: lowerBound95(acceptedRight, accepted.length),
    rule: "one-sided 95% lower bound on accepted accuracy >= 95%",
    rulePasses: lowerBound95(acceptedRight, accepted.length) >= 0.95,
    errors: accepted.filter((r) => !r.deciderRight).map((r) => ({ id: r.id, expected: r.expected, got: { topic: r.d.topic.value, type: r.d.type.value }, style: r.style })),
  },
  hybridMinusNova: { ...diff, criterion: "lower bound above -2 percentage points", passes: diff.low > -0.02 },
  frontierFallback: {
    model: "us.openai.gpt-6.2-sol",
    note: "Second experiment prompted by the first result; thresholds unchanged",
    gptOnly: prop(rows, (r) => r.gptRight),
    hybridWithGpt: prop(rows, (r) => r.hybridGptRight),
    onRejected: {
      comments: rows.length - accepted.length,
      decider: rows.filter((r) => !r.accepted && r.deciderRight).length,
      nova: rows.filter((r) => !r.accepted && r.novaRight).length,
      gpt: rows.filter((r) => !r.accepted && r.gptRight).length,
    },
    hybridWithGptMinusDecider: pairedDifference(rows.map((r) => r.hybridGptRight), rows.map((r) => r.deciderRight)),
    gptCostPer8000Comments: (rows.reduce((s, r) => s + r.g.input_tokens * GPT_PRICE_PER_1M.input + r.g.output_tokens * GPT_PRICE_PER_1M.output, 0) / 1e6 / n) * 8000,
  },
  reweightedToRealMix: {
    method: "type shares (2% bug, 25% request, 73% other), then topic shares within non-bugs, from 200 real comments",
    novaOnly: weighted(rows, (r) => r.novaRight),
    hybrid: weighted(rows, (r) => r.hybridRight),
    coverage: weighted(rows, (r) => r.accepted),
    acceptedAccuracy: weighted(accepted, (r) => r.deciderRight),
  },
  calibration: { topic: calib("topic"), type: calib("type") },
  cost: {
    novaTokensPerComment: { input: novaTokens.input / n, output: novaTokens.output / n },
    novaCostPerComment,
    novaCostPer8000Comments: novaCostPerComment * 8000,
    hybridNovaCostPer8000Comments: novaCostPerComment * 8000 * (1 - accepted.length / n),
  },
  latencyMs: { novaMedian: median(rows.map((r) => r.v.latency_ms)), deciderMedianLocalCpu: median(rows.map((r) => r.d.latencyMs)) },
};
writeFileSync(`${results}test-evaluation.json`, `${JSON.stringify(evaluation, null, 1)}\n`);

// ---- Charts (Vega-Lite rendered to SVG) ----
const render = async (name: string, spec: vegaLite.TopLevelSpec) => {
  const view = new vega.View(vega.parse(vegaLite.compile(spec).spec), { renderer: "none" });
  writeFileSync(`${charts}${name}.svg`, await view.toSVG());
};
const pctFmt = (x: number | null) => (x === null ? "-" : `${(100 * x).toFixed(1)}%`);

const systems = [
  { system: "Nova Micro only", ...evaluation.bothCorrect.novaOnly },
  { system: "GPT 6.2 Sol only", ...evaluation.frontierFallback.gptOnly },
  { system: "Hybrid (GPT)", ...evaluation.frontierFallback.hybridWithGpt },
  { system: "Decider only", ...evaluation.bothCorrect.deciderOnly },
  { system: "Hybrid (Nova)", ...evaluation.bothCorrect.hybrid },
];
await render("accuracy-by-system", {
  $schema: "https://vega.github.io/schema/vega-lite/v5.json",
  title: "Both tags correct on 400 test comments (95% interval)",
  width: 520, height: 220,
  data: { values: systems },
  layer: [
    { mark: { type: "bar", color: "#4c78a8" }, encoding: { x: { field: "system", type: "nominal", sort: null, title: null, axis: { labelAngle: 0 } }, y: { field: "value", type: "quantitative", title: "Accuracy", axis: { format: "%" }, scale: { domain: [0, 1] } } } },
    { mark: { type: "rule", strokeWidth: 2 }, encoding: { x: { field: "system", type: "nominal", sort: null }, y: { field: "low", type: "quantitative" }, y2: { field: "high" } } },
    { mark: { type: "text", dy: -8, dx: 22 }, encoding: { x: { field: "system", type: "nominal", sort: null }, y: { field: "value", type: "quantitative" }, text: { field: "value", type: "quantitative", format: ".1%" } } },
  ],
});

const reliability = (["topic", "type"] as const).flatMap((q) =>
  evaluation.calibration[q].bins.map((b) => ({ question: q, confidence: b.meanConfidence, accuracy: b.accuracy, count: b.count })),
);
await render("calibration", {
  $schema: "https://vega.github.io/schema/vega-lite/v5.json",
  title: "Decider calibration on test (dashed line = perfect)",
  width: 320, height: 320,
  layer: [
    { data: { values: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }, mark: { type: "line", strokeDash: [4, 4], color: "#999" }, encoding: { x: { field: "x", type: "quantitative" }, y: { field: "y", type: "quantitative" } } },
    {
      data: { values: reliability },
      mark: { type: "line", point: { size: 60, filled: true }, strokeWidth: 2 },
      encoding: {
        x: { field: "confidence", type: "quantitative", title: "Mean confidence in bin", scale: { domain: [0, 1] } },
        y: { field: "accuracy", type: "quantitative", title: "Share correct in bin", scale: { domain: [0, 1] } },
        color: { field: "question", type: "nominal", title: "Question" },
      },
    },
  ],
});

const byType = TYPE_IDS.map((t) => ({ type: t, ...evaluation.coverage.byType[t] }));
await render("coverage-by-type", {
  $schema: "https://vega.github.io/schema/vega-lite/v5.json",
  title: "Share of comments the Decider handled alone",
  width: 300, height: 200,
  data: { values: byType },
  layer: [
    { mark: { type: "bar", color: "#59a14f" }, encoding: { x: { field: "type", type: "nominal", title: "Comment type", axis: { labelAngle: 0 } }, y: { field: "value", type: "quantitative", title: "Coverage", axis: { format: "%" }, scale: { domain: [0, 1] } } } },
    { mark: { type: "rule", strokeWidth: 2 }, encoding: { x: { field: "type", type: "nominal" }, y: { field: "low", type: "quantitative" }, y2: { field: "high" } } },
  ],
});

// ---- Plain summary ----
const e = evaluation;
const ci = (p: { low: number; high: number }) => `${pctFmt(p.low)} to ${pctFmt(p.high)}`;
const md = `# Test-set evaluation

Generated by \`npm run evaluate\` on ${new Date().toISOString().slice(0, 10)}. 400 test comments, thresholds frozen from the tuning set: topic confidence >= ${threshold.topic}, type confidence >= ${threshold.type}.

## Both tags correct

| System | Correct | 95% interval |
|---|---|---|
| Nova Micro only | ${e.bothCorrect.novaOnly.k}/${n} (${pctFmt(e.bothCorrect.novaOnly.value)}) | ${ci(e.bothCorrect.novaOnly)} |
| Decider only | ${e.bothCorrect.deciderOnly.k}/${n} (${pctFmt(e.bothCorrect.deciderOnly.value)}) | ${ci(e.bothCorrect.deciderOnly)} |
| Hybrid | ${e.bothCorrect.hybrid.k}/${n} (${pctFmt(e.bothCorrect.hybrid.value)}) | ${ci(e.bothCorrect.hybrid)} |

Hybrid minus Nova Micro (paired): ${pctFmt(e.hybridMinusNova.difference)}, 95% interval ${ci(e.hybridMinusNova)}. Criterion (lower bound above -2 points): **${e.hybridMinusNova.passes ? "met" : "not met"}**.

## Confidence gate

| Measure | Value |
|---|---|
| Coverage | ${e.coverage.overall.k}/${n} (${pctFmt(e.coverage.overall.value)}), 95% interval ${ci(e.coverage.overall)}. Target 25% |
| Coverage: bug / feature request / other | ${TYPE_IDS.map((t) => pctFmt(e.coverage.byType[t]!.value)).join(" / ")} |
| Accepted comments correct (Decider) | ${e.accepted.deciderCorrect.k}/${e.accepted.deciderCorrect.n} (${pctFmt(e.accepted.deciderCorrect.value)}) |
| Nova Micro on the same comments | ${e.accepted.novaCorrectOnSameComments.k}/${e.accepted.novaCorrectOnSameComments.n} (${pctFmt(e.accepted.novaCorrectOnSameComments.value)}) |
| One-sided 95% lower bound on accepted accuracy | ${pctFmt(e.accepted.oneSidedLowerBound95)}. Rule (>= 95%): **${e.accepted.rulePasses ? "met" : "not met"}** |

## Reweighted to the real comment mix

| Measure | Raw | Reweighted |
|---|---|---|
| Nova Micro only | ${pctFmt(e.bothCorrect.novaOnly.value)} | ${pctFmt(e.reweightedToRealMix.novaOnly)} |
| Hybrid | ${pctFmt(e.bothCorrect.hybrid.value)} | ${pctFmt(e.reweightedToRealMix.hybrid)} |
| Coverage | ${pctFmt(e.coverage.overall.value)} | ${pctFmt(e.reweightedToRealMix.coverage)} |
| Accepted accuracy | ${pctFmt(e.accepted.deciderCorrect.value)} | ${pctFmt(e.reweightedToRealMix.acceptedAccuracy)} |

## Calibration (expected calibration error, lower is better)

| Question | ECE | Bootstrap 95% interval |
|---|---|---|
| Topic | ${e.calibration.topic.ece.toFixed(3)} | ${e.calibration.topic.eceInterval95.low.toFixed(3)} to ${e.calibration.topic.eceInterval95.high.toFixed(3)} |
| Type | ${e.calibration.type.ece.toFixed(3)} | ${e.calibration.type.eceInterval95.low.toFixed(3)} to ${e.calibration.type.eceInterval95.high.toFixed(3)} |

## Cost and speed

| Measure | Value |
|---|---|
| Nova Micro tokens per comment | ${e.cost.novaTokensPerComment.input.toFixed(0)} in, ${e.cost.novaTokensPerComment.output.toFixed(1)} out |
| Nova Micro cost per 8,000 comments | $${e.cost.novaCostPer8000Comments.toFixed(3)} |
| Nova Micro cost per 8,000 comments in the hybrid (fallbacks only) | $${e.cost.hybridNovaCostPer8000Comments.toFixed(3)} |
| Median latency | Nova Micro ${e.latencyMs.novaMedian} ms; Decider ${e.latencyMs.deciderMedianLocalCpu} ms on local CPU |

## Second experiment: GPT 6.2 Sol as the fallback

| System | Both correct |
|---|---|
| GPT 6.2 Sol only | ${e.frontierFallback.gptOnly.k}/${n} (${pctFmt(e.frontierFallback.gptOnly.value)}) |
| Hybrid with GPT fallback | ${e.frontierFallback.hybridWithGpt.k}/${n} (${pctFmt(e.frontierFallback.hybridWithGpt.value)}) |

On the ${e.frontierFallback.onRejected.comments} comments the gate rejected: Decider ${e.frontierFallback.onRejected.decider}, Nova Micro ${e.frontierFallback.onRejected.nova}, GPT ${e.frontierFallback.onRejected.gpt} correct.
Hybrid with GPT minus Decider alone: ${pctFmt(e.frontierFallback.hybridWithGptMinusDecider.difference)}, 95% interval ${ci(e.frontierFallback.hybridWithGptMinusDecider)}.
GPT cost per 8,000 comments: $${e.frontierFallback.gptCostPer8000Comments.toFixed(2)} alone, $${(e.frontierFallback.gptCostPer8000Comments * (1 - e.coverage.overall.value!)).toFixed(2)} as the hybrid fallback.

Decider hosting cost is measured separately.
`;
writeFileSync(`${results}test-evaluation.md`, md);
console.log(md);
