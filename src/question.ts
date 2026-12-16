import type { ChoiceQuestion } from "@receptron/laya";
import { type Action, findAction, offeredOn } from "./actions.ts";
import type { Row } from "./rows.ts";

export type Ask = Pick<Row, "tree" | "utterance"> & { offered: readonly Action[] };

/**
 * Laya's published English model reads 512 tokens, 192 of them for the question and its options. A
 * card's 51 actions take 355 and its tree up to 465 in the example rows. The encoder reads up to
 * 8,192, so the window is widened here, and training uses the same numbers so the model learns the
 * layout it is asked in.
 */
export const layout = { max_len: 2048, head_max_len: 768 };

export function askOf(row: Row): Ask {
  return {
    tree: row.tree,
    utterance: row.utterance,
    offered: row.offered
      ? row.offered.flatMap((id) => findAction(id) ?? [])
      : offeredOn(row.screen),
  };
}

/** Marks Playwright adds for a program that clicks. They name nothing and take half the tokens. */
const clickMarks = / \[(?:ref=\w+|cursor=pointer)\]/g;

/** The words come first: a tree too long for the window loses its end, never what was said. */
export function stateOf(ask: Ask): string {
  return `The person said: "${ask.utterance}"\n\nOn screen:\n${ask.tree.replace(clickMarks, "")}`;
}

/** The one question every model is asked, in training, evaluation and use. */
export function questionOf(ask: Ask): ChoiceQuestion {
  return {
    type: "choice",
    instructions: "Which action did the person ask for?",
    criteria: ask.offered.map((action) => action.label),
  };
}

/** The action a chosen label stands for. Labels are unique within `offered`, so the answer is too. */
export function actionOf(ask: Ask, label: string): Action {
  const action = ask.offered.find((offered) => offered.label === label);
  if (!action) throw new Error(`The model answered with an option it was not given: ${label}`);
  return action;
}
