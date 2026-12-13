import { describe, expect, it } from "vitest";
import { buildRequest, parseResponse } from "../src/decider.js";
import { TOPIC_IDS, TYPE_IDS } from "../src/taxonomy.js";

describe("buildRequest", () => {
  it("asks both questions over every option, with the comment as the shared state", () => {
    const request = buildRequest("Search finds wrong");
    expect(request.state).toBe("Search finds wrong");
    expect(Object.keys(request.questions.topic.criteria)).toEqual(TOPIC_IDS);
    expect(Object.keys(request.questions.type.criteria)).toEqual(TYPE_IDS);
  });
});

describe("parseResponse", () => {
  const answer = (choice: string) => ({ type: "choice", choice, probabilities: { [choice]: 0.9 }, confidence: 0.85 });

  it("reads each choice and its confidence", () => {
    const result = parseResponse({ answers: { topic: answer("discovery"), type: answer("bug") } }, 120);
    expect(result.topic).toMatchObject({ value: "discovery", confidence: 0.85 });
    expect(result.type.value).toBe("bug");
    expect(result.latencyMs).toBe(120);
  });

  it.each([
    [{ answers: { topic: answer("watchlist"), type: answer("bug") } }],
    [{ answers: { topic: answer("discovery") } }],
    [{}],
  ])("rejects %j", (body) => {
    expect(() => parseResponse(body, 0)).toThrow(/Unexpected Decider response/);
  });
});
