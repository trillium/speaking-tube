import { spawnSync } from "node:child_process";
import { existsSync, globSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { modelsDir, root } from "../src/models.ts";
import { layout } from "../src/question.ts";
import { readRows } from "../src/rows.ts";
import { trainingRow } from "../src/trainingRow.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    epochs: { type: "string", default: "4" },
    "held-out": { type: "string", default: join(root, "data", "examples", "test.jsonl") },
  },
});
const paths = positionals.length
  ? positionals
  : [join(root, "data", "examples", "train.jsonl"), ...globSync(join(root, "data/runs/*.jsonl"))];

const out = join(modelsDir, "tuned");
mkdirSync(out, { recursive: true });

function write(name: string, from: readonly string[]): string {
  const rows = from.flatMap(readRows);
  const taught = rows.flatMap((row) => trainingRow(row) ?? []);
  console.log(
    `${name}: ${taught.length} rows, ${rows.length - taught.length} without a known answer`,
  );
  const path = join(out, `${name}.jsonl`);
  writeFileSync(path, taught.map((row) => `${JSON.stringify(row)}\n`).join(""));
  return path;
}

const uv = spawnSync(
  "uv",
  [
    ...["run", "--project", join(root, "training"), "python", join(root, "training", "train.py")],
    ...["--rows", write("train", paths)],
    ...["--held-out", write("held-out", [values["held-out"]])],
    ...["--models", modelsDir, "--out", out],
    ...["--max-len", String(layout.max_len), "--head-max-len", String(layout.head_max_len)],
    ...["--epochs", values.epochs],
  ],
  { stdio: "inherit" },
);
if (uv.error) throw new Error("Training needs uv: https://docs.astral.sh/uv", { cause: uv.error });
process.exitCode = uv.status ?? 1;
if (uv.status === 0 && existsSync(join(out, "onnx", "laya.onnx")))
  console.log('Compare it with "pnpm eval".');
