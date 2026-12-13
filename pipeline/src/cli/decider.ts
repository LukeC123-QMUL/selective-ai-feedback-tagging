import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadComments, type SetName } from "../dataset.js";
import { DECIDER_MODEL_ID, decide } from "../decider.js";

/**
 * Asks the Decider both questions for every comment in a set and appends one JSON line per comment
 * to results/decider-<set>.jsonl, with each answer's confidence. Resumes where a run stopped.
 *
 *   npm run decider -- --set tuning
 */

const { values } = parseArgs({ options: { set: { type: "string", default: "tuning" } } });
const set = values.set as SetName;
if (set !== "tuning" && set !== "test") throw new Error("--set must be tuning or test");

const resultsDir = fileURLToPath(new URL("../../results/", import.meta.url));
mkdirSync(resultsDir, { recursive: true });
const outPath = `${resultsDir}decider-${set}.jsonl`;
const done = new Set(
  existsSync(outPath)
    ? readFileSync(outPath, "utf8").split("\n").filter(Boolean).map((l) => (JSON.parse(l) as { id: string }).id)
    : [],
);

const comments = loadComments(set).filter((c) => !done.has(c.id));
// One request at a time: the CPU server processes them serially anyway.
for (const [i, comment] of comments.entries()) {
  const result = await decide(comment.text);
  appendFileSync(
    outPath,
    `${JSON.stringify({ id: comment.id, model: DECIDER_MODEL_ID, ...result, expected: comment.expected, at: new Date().toISOString() })}\n`,
  );
  if ((i + 1) % 10 === 0) console.log(`${i + 1}/${comments.length}`);
}

interface Row {
  topic: { value: string; confidence: number };
  type: { value: string; confidence: number };
  expected: { topic: string; type: string };
  latencyMs: number;
}
const rows: Row[] = readFileSync(outPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const pct = (n: number) => `${((100 * n) / rows.length).toFixed(1)}%`;
const latencies = rows.map((r) => r.latencyMs).sort((a, b) => a - b);
console.log(`Decider on ${set}: ${rows.length} comments`);
console.log(
  `  topic ${pct(rows.filter((r) => r.topic.value === r.expected.topic).length)}, ` +
    `type ${pct(rows.filter((r) => r.type.value === r.expected.type).length)}, ` +
    `both ${pct(rows.filter((r) => r.topic.value === r.expected.topic && r.type.value === r.expected.type).length)}`,
);
console.log(`  median latency ${latencies[Math.floor(latencies.length / 2)]} ms`);
