"""Export a fine-tuned checkpoint to the ONNX files @receptron/laya loads.

Adapted from export/export_onnx.py in https://github.com/receptron/laya, which made the
published export. Copyright (c) 2026 Receptron, under the same MIT terms as this repository.
"""

import json
import shutil
from pathlib import Path

import numpy as np
import onnxruntime
import torch
from laya.train import load_checkpoint

INPUTS = ["input_ids", "attention_mask", "marker_pos", "marker_mask", "qtype"]
CONFIG_KEYS = ("max_len", "head_max_len", "temperature", "temperature_by_options")
# The published export agrees with PyTorch to about this much.
LARGEST_DIFFERENCE = 1e-2


class Decision(torch.nn.Module):
    def __init__(self, model: torch.nn.Module) -> None:
        super().__init__()
        self.model = model

    def forward(self, input_ids, attention_mask, marker_pos, marker_mask, qtype):
        logits, act = self.model(input_ids, attention_mask, marker_pos, marker_mask, qtype)
        return logits, torch.softmax(act.float(), -1)


def example_batch() -> tuple[torch.Tensor, ...]:
    """Two questions of different sizes, so the traced graph keeps every size free."""
    attention = torch.ones(2, 40, dtype=torch.long)
    attention[1, 30:] = 0
    return (
        torch.randint(5, 1000, (2, 40)),
        attention,
        torch.tensor([[3, 9, 15, 21], [3, 9, 0, 0]]),
        torch.tensor([[True, True, True, True], [True, True, False, False]]),
        torch.tensor([0, 2]),
    )


def export(checkpoint: Path, out: Path) -> None:
    model, _tokenizer, config = load_checkpoint(str(checkpoint))
    model.encoder.config.reference_compile = False
    decision = Decision(model).eval()
    example = example_batch()
    batch = torch.export.Dim("batch")
    length = torch.export.Dim("length", min=8)
    options = torch.export.Dim("options", min=2)
    # Gradients stay on: without them PyTorch takes a fused encoder path that cannot be exported.
    program = torch.onnx.export(
        decision,
        example,
        opset_version=18,
        dynamo=True,
        optimize=True,
        input_names=INPUTS,
        output_names=["logits", "act_probs"],
        dynamic_shapes={
            "input_ids": {0: batch, 1: length},
            "attention_mask": {0: batch, 1: length},
            "marker_pos": {0: batch, 1: options},
            "marker_mask": {0: batch, 1: options},
            "qtype": {0: batch},
        },
    )
    out.mkdir(parents=True, exist_ok=True)
    # The weights pass the 2 GB a single ONNX file can hold, so they go beside it.
    program.save(str(out / "laya.onnx"), external_data=True)
    shutil.copytree(checkpoint / "tokenizer", out / "tokenizer", dirs_exist_ok=True)
    kept = {key: config[key] for key in CONFIG_KEYS if key in config}
    (out / "laya_config.json").write_text(json.dumps(kept, indent=1) + "\n")

    with torch.no_grad():
        expected, _act = decision(*example)
    session = onnxruntime.InferenceSession(
        str(out / "laya.onnx"), providers=["CPUExecutionProvider"]
    )
    feeds = {name: value.numpy() for name, value in zip(INPUTS, example, strict=True)}
    logits = session.run(["logits"], feeds)[0]
    difference = float(np.abs(logits - expected.numpy()).max())
    if difference > LARGEST_DIFFERENCE:
        raise SystemExit(f"The exported model differs from the trained one by {difference:.4f}.")
    print(f"Exported to {out}, within {difference:.1e} of the trained model")
