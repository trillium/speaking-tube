import { join } from "node:path";
import { parseArgs } from "node:util";
import { type Chooser, loadLaya } from "../src/laya.ts";
import { baseModelDir, hasModel, root, tunedModelDir } from "../src/models.ts";
import { readRows } from "../src/rows.ts";
import { jev } from "./jev.ts";
import { agentScores, score } from "./score.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    jev: { type: "boolean", default: false },
    misses: { type: "boolean", default: false },
  },
});
const paths = positionals.length ? positionals : [join(root, "data", "examples", "test.jsonl")];
const rows = paths.flatMap(readRows);

const models: (() => Promise<Chooser>)[] = [() => loadLaya(baseModelDir, "Laya as published")];
if (hasModel(tunedModelDir)) models.push(() => loadLaya(tunedModelDir, "Laya fine-tuned"));
if (values.jev) {
  const key = process.env.TYPESAFE_API_KEY;
  if (!key) throw new Error("Set TYPESAFE_API_KEY to compare against Jev.");
  models.push(async () => jev(key));
}

const percent = (right: number, of: number) => `${((right / of) * 100).toFixed(0)}%`;
const table: Record<string, unknown>[] = [];
for (const load of models) {
  const model = await load();
  const { name, rows: asked, right, medianMs, misses } = await score(model, rows);
  await model.close?.();
  table.push({
    name,
    right: `${right} of ${asked}`,
    accuracy: percent(right, asked),
    "median ms": Math.round(medianMs),
  });
  if (values.misses) for (const miss of misses) console.log(name, miss);
}
for (const { name, rows: ran, right } of agentScores(rows))
  table.push({
    name: `${name}, as recorded`,
    right: `${right} of ${ran}`,
    accuracy: percent(right, ran),
  });
console.table(table);
