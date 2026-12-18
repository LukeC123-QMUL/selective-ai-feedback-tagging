import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadComments, type SetName } from "../dataset.js";
import { NOVA_MICRO_MODEL_ID, SYSTEM_PROMPT, costUsd, createNovaTagger } from "../nova.js";
import { createHash } from "node:crypto";

/**
 * Tags every comment in a set with Nova Micro and appends one JSON line per comment to
 * results/nova-<set>.jsonl. Re-running skips comments already tagged, so a failed run can resume.
 *
 *   npm run baseline -- --set tuning
 *   npm run baseline -- --set test --model us.openai.gpt-6.2-sol --name gpt
 *
 * Cost below uses Nova Micro prices; for other models compute it from the saved token counts.
 */

const { values } = parseArgs({
  options: {
    set: { type: "string", default: "tuning" },
    concurrency: { type: "string", default: "5" },
    model: { type: "string", default: NOVA_MICRO_MODEL_ID },
    name: { type: "string", default: "nova" },
  },
});
const set = values.set as SetName;
if (set !== "tuning" && set !== "test") throw new Error("--set must be tuning or test");

const resultsDir = fileURLToPath(new URL("../../results/", import.meta.url));
mkdirSync(resultsDir, { recursive: true });
const outPath = `${resultsDir}${values.name}-${set}.jsonl`;

const done = new Set(
  existsSync(outPath)
    ? readFileSync(outPath, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => (JSON.parse(line) as { id: string }).id)
    : [],
);
const comments = loadComments(set).filter((c) => !done.has(c.id));
const tag = createNovaTagger(undefined, values.model);
const promptSha = createHash("sha256").update(SYSTEM_PROMPT).digest("hex").slice(0, 12);

let next = 0;
let failures = 0;
const worker = async () => {
  while (next < comments.length) {
    const comment = comments[next++]!;
    try {
      const result = await tag(comment.text);
      appendFileSync(
        outPath,
        `${JSON.stringify({
          id: comment.id,
          model: values.model,
          system_prompt_sha: promptSha,
          predicted: result.tags,
          expected: comment.expected,
          input_tokens: result.inputTokens,
          output_tokens: result.outputTokens,
          latency_ms: result.latencyMs,
          attempts: result.attempts,
          at: new Date().toISOString(),
        })}\n`,
      );
    } catch (error) {
      failures += 1;
      console.error(`${comment.id}: ${(error as Error).message}`);
    }
  }
};

await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));

interface Row {
  predicted: { topic: string; type: string };
  expected: { topic: string; type: string };
  input_tokens: number;
  output_tokens: number;
  latency_ms: number;
}
const rows: Row[] = readFileSync(outPath, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));
const pct = (n: number) => `${((100 * n) / rows.length).toFixed(1)}%`;
const topicRight = rows.filter((r) => r.predicted.topic === r.expected.topic).length;
const typeRight = rows.filter((r) => r.predicted.type === r.expected.type).length;
const bothRight = rows.filter(
  (r) => r.predicted.topic === r.expected.topic && r.predicted.type === r.expected.type,
).length;
const tokens = rows.reduce(
  (sum, r) => ({ inputTokens: sum.inputTokens + r.input_tokens, outputTokens: sum.outputTokens + r.output_tokens }),
  { inputTokens: 0, outputTokens: 0 },
);
const latencies = rows.map((r) => r.latency_ms).sort((a, b) => a - b);

console.log(`${values.model} on ${set}: ${rows.length} comments (${comments.length - failures} new, ${failures} failed)`);
console.log(`  topic ${pct(topicRight)}, type ${pct(typeRight)}, both ${pct(bothRight)}`);
console.log(
  `  tokens in ${tokens.inputTokens}, out ${tokens.outputTokens}, cost $${costUsd(tokens).toFixed(5)}, ` +
    `median latency ${latencies[Math.floor(latencies.length / 2)]} ms`,
);
