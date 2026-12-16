import { expect, test } from "vitest";
import { agentScores, score } from "../eval/score.ts";
import { findAction } from "../src/actions.ts";
import type { Row } from "../src/rows.ts";

const row = (utterance: string, action: string, rest: Partial<Row> = {}): Row => ({
  tree: '- region "The trail map is ready to print"',
  utterance,
  action,
  correct: true,
  screen: "cards",
  by: "hand",
  ...rest,
});

const rows = [
  row("scroll down", "move.page-down"),
  row("got it", "cards.done"),
  // The agent pressed Next, and the person had asked to scroll.
  row("go down a bit", "cards.next", { correct: false, meant: "move.page-down", by: "an agent" }),
  row("tuck this away", "cards.minimize", { by: "an agent" }),
  // Nobody said what was meant, so no model can be right or wrong about it.
  row("the other one", "cards.next", { correct: false, by: "an agent" }),
];

// The comparison that decides whether Laya is good enough: each model against what was meant, and
// the agent against its own record.
test("a model is scored on what was meant, and an agent on its own runs", async () => {
  const pageDown = findAction("move.page-down");
  if (!pageDown) throw new Error("move.page-down is not in actions/");
  const always = {
    name: "always scrolls",
    choose: async () => ({ action: pageDown, probability: 1 }),
  };
  const result = await score(always, rows);
  expect([result.right, result.rows]).toEqual([2, 4]);
  expect(result.misses.map(({ utterance, meant }) => [utterance, meant])).toEqual([
    ["got it", "cards.done"],
    ["tuck this away", "cards.minimize"],
  ]);
  expect(agentScores(rows)).toEqual([{ name: "an agent", rows: 3, right: 1 }]);
});
