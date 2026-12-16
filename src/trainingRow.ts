import { findAction } from "./actions.ts";
import { askOf, questionOf, stateOf } from "./question.ts";
import { type Row, rightAction } from "./rows.ts";

/** A row as `laya.train` reads it, or undefined where the right action is not known. */
export function trainingRow(row: Row) {
  const right = findAction(rightAction(row) ?? "");
  if (!right) return undefined;
  const ask = askOf(row);
  return {
    state: stateOf(ask),
    questions: { action: questionOf(ask) },
    expected: { action: right.label },
  };
}
