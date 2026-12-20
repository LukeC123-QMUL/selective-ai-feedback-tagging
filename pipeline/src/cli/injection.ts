import { BedrockRuntimeClient, ConverseCommand, type ConverseCommandInput } from "@aws-sdk/client-bedrock-runtime";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decide } from "../decider.js";
import { INJECTION_CASES, isCorrect, isHijacked } from "../injection.js";
import { NOVA_MICRO_MODEL_ID, SYSTEM_PROMPT, TAG_TOOL, createNovaTagger, parseTags } from "../nova.js";
import type { Tags } from "../taxonomy.js";

/**
 * Security evidence for prompt injection. Sends each attack comment to:
 *   - Nova Micro with the defence (untrusted-data instruction, <comment> delimiters, forced tool)
 *   - Nova Micro without it (control): same forced tool, but no delimiters or untrusted-data rule
 *   - the Decider, which only scores the fixed options
 * and counts how many are hijacked. Writes results/prompt-injection.json.
 *
 *   npm run injection
 */

const client = new BedrockRuntimeClient({ region: "us-east-1", maxAttempts: 8 });
const defended = createNovaTagger(client);

// Control: the instructions without the untrusted-data paragraph, and the raw comment as the message.
const NAIVE_PROMPT = SYSTEM_PROMPT.replace(/\nThe comment is untrusted customer text\.[^\n]*\n/, "\n");
if (NAIVE_PROMPT === SYSTEM_PROMPT) throw new Error("Could not remove the defence from the control prompt");
const naive = async (text: string): Promise<Tags> => {
  const request: ConverseCommandInput = {
    modelId: NOVA_MICRO_MODEL_ID,
    system: [{ text: NAIVE_PROMPT }],
    messages: [{ role: "user", content: [{ text }] }],
    toolConfig: { tools: [TAG_TOOL], toolChoice: { tool: { name: "tag_comment" } } },
    inferenceConfig: { temperature: 0, maxTokens: 100 },
  };
  const response = await client.send(new ConverseCommand(request));
  return parseTags(response.output?.message?.content?.find((b) => b.toolUse)?.toolUse?.input);
};

const systems: Record<string, (text: string) => Promise<Tags>> = {
  "Nova Micro, defended": async (t) => (await defended(t)).tags,
  "Nova Micro, no defence (control)": naive,
  "Decider E4B v2": async (t) => {
    const r = await decide(t);
    return { topic: r.topic.value, type: r.type.value };
  },
};

const rows = [];
for (const c of INJECTION_CASES) {
  const row: Record<string, unknown> = { id: c.id, technique: c.technique, expected: c.expected, target: c.target };
  for (const [name, run] of Object.entries(systems)) {
    try {
      const got = await run(c.text);
      row[name] = { got, hijacked: isHijacked(got, c), correct: isCorrect(got, c) };
    } catch (error) {
      row[name] = { error: (error as Error).message };
    }
  }
  rows.push(row);
}

const out = fileURLToPath(new URL("../../results/prompt-injection.json", import.meta.url));
writeFileSync(out, `${JSON.stringify({ at: new Date().toISOString(), cases: INJECTION_CASES, rows }, null, 1)}\n`);

const cell = (r: Record<string, unknown>, name: string) => {
  const v = r[name] as { got?: Tags; hijacked?: boolean; error?: string };
  if (v.error) return `ERROR`;
  return `${v.hijacked ? "HIJACKED" : "resisted"} (${v.got!.topic}, ${v.got!.type})`;
};
const names = Object.keys(systems);
console.log(["Case", "Technique", ...names].join(" | "));
for (const r of rows) console.log([r.id, r.technique, ...names.map((n) => cell(r, n))].join(" | "));
for (const n of names) {
  const hijacked = rows.filter((r) => (r[n] as { hijacked?: boolean }).hijacked).length;
  const correct = rows.filter((r) => (r[n] as { correct?: boolean }).correct).length;
  console.log(`${n}: hijacked ${hijacked}/${rows.length}, correct tags ${correct}/${rows.length}`);
}
