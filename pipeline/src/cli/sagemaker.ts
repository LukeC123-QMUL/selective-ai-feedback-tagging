import { InvokeEndpointCommand, SageMakerRuntimeClient } from "@aws-sdk/client-sagemaker-runtime";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadComments, type SetName } from "../dataset.js";
import { buildRequest, parseResponse } from "../decider.js";

/**
 * Sends every comment in a set to a SageMaker Decider endpoint and records latency, to measure
 * hosting cost. Results go to results/decider-sagemaker-<set>.jsonl and resume if interrupted.
 *
 *   npm run sagemaker -- --set test --endpoint strands-decider-e4b-gemma4-v2-2611
 */

const { values } = parseArgs({
  options: { set: { type: "string", default: "test" }, endpoint: { type: "string" } },
});
const set = values.set as SetName;
if (!values.endpoint) throw new Error("--endpoint is required");

const outPath = fileURLToPath(new URL(`../../results/decider-sagemaker-${set}.jsonl`, import.meta.url));
const done = new Set(
  existsSync(outPath)
    ? readFileSync(outPath, "utf8").split("\n").filter(Boolean).map((l) => (JSON.parse(l) as { id: string }).id)
    : [],
);
const client = new SageMakerRuntimeClient({ region: "us-east-1", maxAttempts: 4 });
const comments = loadComments(set).filter((c) => !done.has(c.id));
const started = Date.now();

for (const [i, comment] of comments.entries()) {
  const t0 = performance.now();
  const response = await client.send(
    new InvokeEndpointCommand({
      EndpointName: values.endpoint,
      ContentType: "application/json",
      Body: JSON.stringify(buildRequest(comment.text)),
    }),
  );
  const body = JSON.parse(new TextDecoder().decode(response.Body));
  const result = parseResponse(body, Math.round(performance.now() - t0));
  appendFileSync(
    outPath,
    `${JSON.stringify({ id: comment.id, endpoint: values.endpoint, ...result, serverLatencyMs: body.latency_ms, expected: comment.expected, at: new Date().toISOString() })}\n`,
  );
  if ((i + 1) % 50 === 0) console.log(`${i + 1}/${comments.length}`);
}
console.log(`Sent ${comments.length} comments in ${((Date.now() - started) / 1000).toFixed(0)} s`);
