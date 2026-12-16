import { Laya } from "@receptron/laya";
import type { Action } from "./actions.ts";
import { hasModel } from "./models.ts";
import { type Ask, actionOf, layout, questionOf, stateOf } from "./question.ts";

/** What any model answers: the action it picked and how likely it holds each offered one. */
export type Choice = { action: Action; probability: number };
export type Chooser = { name: string; choose(ask: Ask): Promise<Choice>; close?(): Promise<void> };

export async function loadLaya(modelDir: string, name: string): Promise<Chooser> {
  if (!hasModel(modelDir))
    throw new Error(`There is no model in ${modelDir}. Run "pnpm run setup" to fetch Laya.`);
  const laya = await Laya.load({
    modelDir,
    // The Mac's GPU answers in under half the CPU's time with the same picks. CoreML is slower than both.
    executionProviders: process.platform === "darwin" ? ["webgpu", "cpu"] : ["cpu"],
    // Below errors, the runtime warns on every load that it keeps small steps on the CPU.
    sessionOptions: { logSeverityLevel: 3 },
  });
  Object.assign(laya.config, layout);
  return {
    name,
    async choose(ask) {
      const { answers } = await laya.systemOne(stateOf(ask), { action: questionOf(ask) });
      return {
        action: actionOf(ask, answers.action.choice),
        probability: answers.action.answer_confidence,
      };
    },
    close: () => laya.close(),
  };
}
