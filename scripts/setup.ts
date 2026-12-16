import { ensureBundle } from "@receptron/laya";
import { baseModelDir, modelsDir, onnxModel } from "../src/models.ts";

const shown = new Map<string, number>();
await ensureBundle({
  ...onnxModel,
  cacheDir: modelsDir,
  onProgress: ({ file, received, total }) => {
    if (!total) return;
    const tenth = Math.floor((received / total) * 10);
    if (tenth === (shown.get(file) ?? -1)) return;
    shown.set(file, tenth);
    console.log(`${file}: ${tenth * 10}% of ${(total / 1e6).toFixed(0)} MB`);
  },
});
console.log(`Laya is ready in ${baseModelDir}`);
