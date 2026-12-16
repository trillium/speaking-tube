"""Fine-tune Laya on rows scripts/train.ts wrote, then export it for the Node runtime.

Run through `pnpm train`, which writes the rows with the same question the app asks.
"""

import argparse
import json
from pathlib import Path

from huggingface_hub import snapshot_download
from laya.train import TrainConfig, finetune, resolve_device

from export_onnx import export

CHECKPOINT = "convaiinnovations/laya"
# Pinned by commit: the English checkpoint the published ONNX export was made from.
REVISION = "ed6524f5ce8961e6b8dbd25004fa9b8ac8e80ec5"
CHECKPOINT_FILES = ["rl_agent_config.json", "model.safetensors", "tokenizer/*", "encoder/*"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rows", type=Path, required=True)
    parser.add_argument("--held-out", type=Path)
    parser.add_argument("--models", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--max-len", type=int, required=True)
    parser.add_argument("--head-max-len", type=int, required=True)
    parser.add_argument("--epochs", type=int, required=True)
    args = parser.parse_args()

    device = resolve_device("auto")
    if device.type == "cpu":
        raise SystemExit("No GPU found. Training needs Apple Silicon (Metal) or CUDA.")

    base = snapshot_download(
        CHECKPOINT,
        revision=REVISION,
        allow_patterns=CHECKPOINT_FILES,
        local_dir=args.models / "laya-checkpoint" / REVISION,
    )
    checkpoint = args.out / "checkpoint"
    config = TrainConfig(
        epochs=args.epochs,
        # Two rows at a time fit in 32 GB of shared memory; four of those make one step.
        micro_batch=2,
        grad_accum=4,
        max_len=args.max_len,
        head_max_len=args.head_max_len,
        # The offered actions always come in one order, which the model would learn instead.
        shuffle_options=("choice",),
        eval_data=str(args.held_out) if args.held_out else None,
    )
    summary = finetune(str(args.rows), base, str(checkpoint), config, device=device.type)
    (args.out / "report.json").write_text(json.dumps(summary["train_report"], indent=2) + "\n")
    export(checkpoint, args.out / "onnx")


if __name__ == "__main__":
    main()
