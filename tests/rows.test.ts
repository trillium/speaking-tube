import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { root } from "../src/models.ts";
import { appendRow, readRows } from "../src/rows.ts";
import { trainingRow } from "../src/trainingRow.ts";

/** A real tree, read from a card in Infinitary's window. */
const [example] = readRows(join(root, "data", "examples", "train.jsonl"));
if (!example) throw new Error("data/examples/train.jsonl is empty");
const { tree } = example;

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "speaking-tube-"));
});
afterEach(() => rmSync(folder, { recursive: true }));

// The action list is the whole vocabulary, so a row naming anything else would teach an option the
// model is never offered.
test("a row naming an action outside the list is refused and not written", () => {
  const file = join(folder, "rows.jsonl");
  const row = { tree, utterance: "go down a bit", correct: true, by: "an agent" };
  expect(() => appendRow(file, { ...row, action: "scroll-down" })).toThrow(
    '"scroll-down" is not in actions/',
  );
  appendRow(file, { ...row, action: "move.page-down" });
  expect(readFileSync(file, "utf8").trim().split("\n")).toHaveLength(1);
  expect(readRows(file)[0]?.action).toBe("move.page-down");
});

// A row keeps whether the agent was right, so its mistakes are never taught as answers.
describe("a row where the agent was wrong", () => {
  const wrong = {
    tree,
    utterance: "go down a bit",
    action: "cards.next",
    correct: false,
    screen: "cards" as const,
    by: "an agent",
  };

  test("teaches nothing when nobody said what was meant", () => {
    expect(trainingRow(wrong)).toBeUndefined();
  });

  test("teaches what was meant when that is known", () => {
    expect(trainingRow({ ...wrong, meant: "move.page-down" })?.expected).toEqual({
      action: "Scroll down a page",
    });
  });
});
