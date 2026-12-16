import { expect, test } from "vitest";
import { actions, screens } from "../src/actions.ts";

// The model answers with a label, and a row names an id. Two actions sharing either on a screen
// would make an answer stand for the wrong one.
test("an id names one action, and a label names one action on its screen", () => {
  expect(actions.length).toBeGreaterThan(0);
  expect(new Set(actions.map(({ id }) => id)).size).toBe(actions.length);
  for (const screen of screens) {
    const labels = actions.filter((action) => action.screen === screen).map(({ label }) => label);
    expect(new Set(labels).size, screen).toBe(labels.length);
  }
});
