import { existsSync } from "node:fs";
import { join } from "node:path";

export const root = join(import.meta.dirname, "..");
export const modelsDir = join(root, "models");

/**
 * Pinned by commit, so a change published upstream never reaches a working copy unread.
 * Only the English checkpoint has a published ONNX export.
 */
export const onnxModel = {
  repo: "receptron/laya-onnx",
  revision: "d42786bdff8a7550316339c5fbf8f46caa83ea1b",
};

/** Where `ensureBundle` from @receptron/laya puts that revision under `modelsDir`. */
export const baseModelDir = join(modelsDir, onnxModel.repo.replace("/", "--"), onnxModel.revision);

/** Where `pnpm train` leaves the fine-tuned model. */
export const tunedModelDir = join(modelsDir, "tuned", "onnx");

export function hasModel(dir: string): boolean {
  return existsSync(join(dir, "laya.onnx"));
}
