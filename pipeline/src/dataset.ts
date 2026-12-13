import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "csv-parse/sync";
import { isCommentType, isTopic, type Tags } from "./taxonomy.js";

export type SetName = "tuning" | "test";

export interface Comment {
  id: string;
  text: string;
  expected: Tags;
  style: string;
}

const datasetDir = fileURLToPath(new URL("../../dataset/data/", import.meta.url));

export const loadComments = (set: SetName): Comment[] => {
  const rows: Record<string, string>[] = parse(readFileSync(`${datasetDir}slots-${set}.csv`, "utf8"), {
    columns: true,
    skip_empty_lines: true,
  });
  return rows.map((row) => {
    const { id, text, intended_topic: topic, intended_type: type, style } = row;
    if (!id || !text || !isTopic(topic) || !isCommentType(type) || !style) {
      throw new Error(`Invalid dataset row: ${JSON.stringify(row)}`);
    }
    return { id, text, expected: { topic, type }, style };
  });
};
