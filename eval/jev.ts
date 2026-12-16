import { z } from "zod";
import type { Chooser } from "../src/laya.ts";
import { type Ask, questionOf, stateOf } from "../src/question.ts";

export const JEV_MODEL = "jev-1.14.0";
const JEV_URL = "https://api.typesafe.ai/v1/systemone";

const answerSchema = z.object({
  model: z.string(),
  answers: z.object({ action: z.object({ choice: z.string(), confidence: z.number() }) }),
});

/**
 * TypeSafe AI's hosted model, only to compare against. It lives in eval/ so nothing a person runs
 * can come to depend on it, and calling it sends the rows' words and card text to TypeSafe.
 */
export function jev(apiKey: string, url = JEV_URL): Chooser {
  return {
    name: JEV_MODEL,
    async choose(ask: Ask) {
      const { instructions } = questionOf(ask);
      const response = await fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: JEV_MODEL,
          state: stateOf(ask),
          questions: {
            action: {
              type: "choice",
              instructions,
              criteria: Object.fromEntries(ask.offered.map(({ id, label }) => [id, label])),
            },
          },
        }),
      });
      if (!response.ok)
        throw new Error(`Jev answered ${response.status}: ${await response.text()}`);
      const { choice, confidence } = answerSchema.parse(await response.json()).answers.action;
      const action = ask.offered.find(({ id }) => id === choice);
      if (!action) throw new Error(`Jev answered with an option it was not given: ${choice}`);
      return { action, probability: confidence };
    },
  };
}
