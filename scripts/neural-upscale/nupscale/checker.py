"""Fine-tune T16 on matched checker-training.mjs captures. Run from repo root with
PYTHONPATH=scripts/neural-upscale python -m nupscale.checker <captures> <model-store>.
The blind benchmark is a separate replay, never used for checkpoint selection.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

from .export import export_model, weight_hash
from .model import Upscaler
from .reconstruct import predict, reconstruct

PHASES = ((0, 0), (1, 0), (1, 1), (0, 1))
HALO = 5  # T16 dilations 1, 2, 1, 1
SIZE = 32
DEFAULT_TEACHER = Path("public/assets/lab/upscale/t16-rgb-v32.json")


@torch.no_grad()
def load_t16(path: Path, masked: bool) -> Upscaler:
    doc = json.loads(path.read_text())
    if (doc["id"], doc["inputs"], doc["head"]) != ("t16", "rgb", None):
        raise ValueError("expected T16 RGB without a head")
    net = Upscaler("t16", "rgbp" if masked else "rgb")
    for conv, layer in zip(net.convs, doc["layers"], strict=True):
        for name in ("weights", "bias"):
            dst = conv.weight if name == "weights" else conv.bias
            src = np.frombuffer(base64.b64decode(layer[name]), "<f4").copy()
            dst.zero_()
            if name == "weights":
                dst = dst[:, :layer["inC"]]
            dst.copy_(torch.from_numpy(src).view_as(dst))
    net.in_scale[:4] = torch.tensor(doc["inScale"])
    net.in_offset[:4] = torch.tensor(doc["inOffset"])
    if not masked and weight_hash(net) != doc["weightHash"]:
        raise ValueError("corrupt teacher")
    return net


def phase_mask(h, w, phase):
    """The sampled lattice, including true misses. Compute before cropping."""
    sx, sy = PHASES[phase]
    mask = np.zeros((h, w, 1), dtype=np.float32)
    mask[sy::2, sx::2] = 1
    return mask


def manifest(root: Path):
    rows = json.loads((root / "pairs.json").read_text())
    groups = {split: {r["seed"] for r in rows if r["split"] == split} for split in ("train", "val")}
    if (not all(groups.values()) or groups["train"] & groups["val"] or
            len({r["key"] for r in rows}) != len(rows) or
            any(r["seed"] == 12345 or r["split"] not in groups or r["phase"] not in range(4) for r in rows)):
        raise ValueError("invalid or overlapping training, validation or benchmark sequences")
    return rows


def patches(root, rows, split, rng):
    def read(mode, row):
        frame = np.fromfile(root / f'{mode}-{row["key"]}.bin', '<f4').reshape(300, 400, 4)
        if not np.isfinite(frame).all() or not (frame[..., 3] < 1).any():
            raise ValueError(f'bad {mode} input {row["key"]}')
        return frame

    for row in rows:
        if row["split"] != split:
            continue
        ship = read("ship", row)
        adaptive = read("adaptive", row)
        x = np.concatenate((adaptive, phase_mask(300, 400, row["phase"]), ship), axis=-1)
        # Sample foreground, including boundaries, with random offsets within each crop.
        yy, xx = np.where((adaptive[..., 3] < 1) | (ship[..., 3] < 1))
        for idx in rng.integers(len(xx), size=32):
            y = np.clip(yy[idx] - rng.integers(8, 24), 0, 300 - SIZE)
            x0 = np.clip(xx[idx] - rng.integers(8, 24), 0, 400 - SIZE)
            yield x[y:y+SIZE, x0:x0+SIZE]


@torch.no_grad()
def cache(root, rows, split, teacher, device):
    # Cache the teacher and deterministic depth-based colour source once for both runs.
    rng = np.random.default_rng(732 if split == "train" else 733)
    crops = torch.from_numpy(np.stack(list(patches(root, rows, split, rng)))).permute(0, 3, 1, 2)
    inputs, targets = [], []
    for batch in crops.split(64):
        batch = batch.to(device)
        x, full = batch[:, :5], batch[:, 5:]
        target = predict(teacher, full, 0.1, 200)
        source = reconstruct(x[:, :4], x.new_zeros((len(x), 16, SIZE, SIZE)))
        fields = torch.cat([source.src_rgb, source.margin, source.src_exists,
                            target.rgb, target.covered], dim=1)
        r = HALO * 2
        inputs.append(x.contiguous())
        targets.append(fields[:, :, r:-r, r:-r].contiguous())
    return torch.cat(inputs), torch.cat(targets)


def evaluate(net, x, fields):
    # Each output has to use the existing neighbour rule. Ignore unfillable holes
    # in the gradients but count them in reported coverage and colour errors.
    residual = F.pixel_shuffle(net(x, 0.1, 200)[:, :, HALO:-HALO, HALO:-HALO], 2)
    src, own, exists, target, hit = fields.split([3, 1, 1, 3, 1], dim=1)
    margin = own + residual[:, 3:]
    rgb = src + residual[:, :3]
    colour = ((rgb - target).abs() / (0.08 + target)).mean(1, keepdim=True)
    hinge = F.relu(0.18 - (2 * hit - 1) * margin)
    loss = ((colour * hit + 0.65 * hinge) * exists).mean()
    with torch.no_grad():
        cover = (margin > 0).float() * exists
        pred = rgb.clamp(0, 1).pow(1 / 2.2) * cover
        err = (pred - target.clamp(0, 1).pow(1 / 2.2)).abs().mean()
        metrics = torch.stack([err * 255, (cover - hit).abs().mean() * 100])
    return loss, metrics


@torch.no_grad()
def score(net, val):
    x, y = val
    values = [evaluate(net, a, b)[1] for a, b in zip(x.split(64), y.split(64))]
    mae, coverage = torch.stack(values).mean(0).tolist()
    return {"patchMAE": mae, "coverageErrorPct": coverage}


def run(args):
    torch.set_num_threads(3)
    root, device = args.captures, args.device
    rows = manifest(root)
    digest = hashlib.sha256((root / "pairs.json").read_bytes()).hexdigest()[:16]
    teacher = load_t16(args.teacher, False).to(device)
    train = cache(root, rows, "train", teacher, device)
    val = cache(root, rows, "val", teacher, device)
    baseline = score(teacher, val)
    print(device, len(train[0]), len(val[0]), baseline, flush=True)
    for masked in (True, False):
        torch.manual_seed(117)
        name = args.name + ("-phase" if masked else "-rgb")
        dest = args.output / name
        net = load_t16(args.teacher, masked).to(device)
        opt = torch.optim.Adam(net.parameters(), lr=0.0005)
        schedule = torch.optim.lr_scheduler.CosineAnnealingLR(opt, args.steps, eta_min=0.00004)
        history, best = [{"step": 0, **baseline}], float("inf")
        order = torch.randint(len(train[0]), (args.steps, args.batch))
        started = time.monotonic()
        for step, idx in enumerate(order, 1):
            idx = idx.to(device)
            opt.zero_grad(set_to_none=True)
            loss, _ = evaluate(net, *(t.index_select(0, idx) for t in train))
            loss.backward()
            opt.step()
            schedule.step()
            if step % 250 == 0 or step == args.steps or step == 50:
                metrics = score(net, val)
                print(name, step, round(time.monotonic()-started, 2), metrics, flush=True)
                history.append({"step": step, **metrics})
                if metrics["patchMAE"] < best:
                    best = metrics["patchMAE"]
                    export_model(net, dest, run=name, step=step, dataset="checker-crowds",
                                 manifest_hash=digest, metrics=metrics)
                (dest / "validation.json").write_text(json.dumps(history, indent=2) + "\n")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("captures", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--teacher", type=Path, default=DEFAULT_TEACHER)
    cli.add_argument("--steps", type=int, default=10000)
    cli.add_argument("--batch", type=int, default=16)
    cli.add_argument("--name", default="checker-long")
    cli.add_argument("--device", default="cuda" if torch.cuda.is_available() else
                     "mps" if torch.backends.mps.is_available() else "cpu")
    run(cli.parse_args())
