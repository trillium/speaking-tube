import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { actions, offeredOn, screens } from "../src/actions.ts";
import { Infinitary } from "../src/infinitary.ts";
import { root } from "../src/models.ts";
import { appendRow } from "../src/rows.ts";

const usage = `Record one thing an agent did for a person, as a training row.

  pnpm record --tree <file, or - for stdin> --said "go down a bit" \\
              --action move.page-down --correct yes --by <agent's model>

  --meant <action>   the action that was meant, when --correct is no and you know it
  --screen <screen>  ${screens.join(", ")} (cards when left out)
  --live             leave out the actions the open Infinitary window refuses now
  --out <file>       data/runs/<today>.jsonl when left out, which git ignores
  --list             print every action id and what it does, then stop`;

const { values } = parseArgs({
  options: {
    tree: { type: "string" },
    said: { type: "string" },
    action: { type: "string" },
    correct: { type: "string" },
    by: { type: "string" },
    meant: { type: "string" },
    screen: { type: "string", default: "cards" },
    live: { type: "boolean", default: false },
    out: { type: "string" },
    list: { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});

async function refusedNow(): Promise<Set<string>> {
  const app = await Infinitary.open();
  try {
    return new Set((await app.commands()).flatMap(({ id, refusal }) => (refusal ? id : [])));
  } finally {
    await app.close();
  }
}

async function record(tree: string): Promise<void> {
  const screen = z.enum(screens).parse(values.screen);
  const correct = z
    .enum(["yes", "no"], { error: "--correct takes yes or no" })
    .safeParse(values.correct);
  if (!correct.success) throw new Error(z.prettifyError(correct.error));
  const out =
    values.out ?? join(root, "data", "runs", `${new Date().toISOString().slice(0, 10)}.jsonl`);
  const row = appendRow(out, {
    tree: readFileSync(tree === "-" ? 0 : tree, "utf8").trimEnd(),
    utterance: values.said ?? "",
    action: values.action ?? "",
    correct: correct.data === "yes",
    ...(values.meant ? { meant: values.meant } : {}),
    screen,
    ...(values.live ? { offered: offeredOn(screen, await refusedNow()).map(({ id }) => id) } : {}),
    by: values.by ?? "",
  });
  console.log(`Recorded "${row.utterance}" as ${row.action} in ${out}`);
}

if (values.list) {
  for (const { id, label, screen } of actions) console.log(`${screen}\t${id}\t${label}`);
} else if (values.help || !values.tree) {
  console.log(usage);
  if (!values.help) process.exitCode = 1;
} else {
  await record(values.tree).catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
