import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { findAction, screens } from "./actions.ts";

const actionId = z.string().refine((id) => findAction(id) !== undefined, {
  error: (issue) => `"${issue.input}" is not in actions/`,
});

/** One thing a person said, what was on screen, and what the agent did about it. */
export const rowSchema = z
  .strictObject({
    /** The card's accessibility tree as text, one node a line, as Playwright's ariaSnapshot writes it. */
    tree: z.string().min(1),
    utterance: z.string().min(1),
    /** The action the agent took. */
    action: actionId,
    /** Whether that was what the person meant. */
    correct: z.boolean(),
    /** The action that was meant, where the agent took another one and it is known. */
    meant: actionId.optional(),
    screen: z.enum(screens).default("cards"),
    /** The actions the window could run then. Left out, every action on the screen was offered. */
    offered: z.array(actionId).min(1).optional(),
    /** Who took the action: the agent's model name, or "hand" for a row a person wrote. */
    by: z.string().min(1),
  })
  .superRefine((row, context) => {
    if (row.correct && row.meant && row.meant !== row.action)
      context.addIssue({
        code: "custom",
        path: ["meant"],
        message: "a correct row meant its action",
      });
    const right = rightAction(row);
    if (right && row.offered && !row.offered.includes(right))
      context.addIssue({ code: "custom", path: ["offered"], message: `leaves out "${right}"` });
  });

export type Row = z.infer<typeof rowSchema>;

/** The action a row teaches, or undefined where the agent was wrong and nobody said what was meant. */
export function rightAction(row: Pick<Row, "action" | "correct" | "meant">): string | undefined {
  return row.correct ? row.action : row.meant;
}

function checkRow(row: unknown, where: string): Row {
  const checked = rowSchema.safeParse(row);
  if (!checked.success) throw new Error(`${where}: ${z.prettifyError(checked.error)}`);
  return checked.data;
}

export function readRows(path: string): Row[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .flatMap((line, index) =>
      line.trim() ? [checkRow(JSON.parse(line), `${path}:${index + 1}`)] : [],
    );
}

export function appendRow(path: string, row: z.input<typeof rowSchema>): Row {
  const checked = checkRow(row, "Not recorded");
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(checked)}\n`);
  return checked;
}
