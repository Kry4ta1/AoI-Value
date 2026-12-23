"""Train both AoI Value networks on ordered, single-seat trajectories."""

import argparse
import base64
import json
import random
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

ROOT = Path(__file__).resolve().parent
# Output id, hidden width, dropout, TD lambda
MODELS = [("td50", 192, 0.06, 0.82), ("td52", 256, 0.08, 0.90)]


def dataset(path, device):
    # The same opening, including all its seat rotations, stays in one split.
    groups, rows = [], []
    with path.open(encoding="utf8") as stream:
        for line, text in enumerate(stream, 1):
            item = json.loads(text)
            steps, key = item["steps"], item["opening"]
            if not isinstance(key, str) or not key or item["seat"] not in range(4):
                raise ValueError(f"Bad opening or seat on line {line}")
            rounds = [step["round"] for step in steps]
            if sorted(set(rounds)) != [1, 2, 3, 4, 5, 6] or rounds != sorted(rounds):
                raise ValueError(f"Expected all six rounds in order on line {line}")
            groups.append(key)
            rows.append(
                np.asarray(
                    [
                        [
                            r - 1,
                            j == 0 or r != rounds[j - 1],
                            j == len(steps) - 1,
                            step["vp"],
                            item["score"],
                            *step["features"],
                        ]
                        for j, (r, step) in enumerate(zip(rounds, steps))
                    ],
                    dtype=np.float32,
                )
            )
            if rows[-1].shape[1] != 397 or not np.isfinite(rows[-1]).all():
                raise ValueError(f"Expected finite scores and 392 features on line {line}")

    openings = sorted(set(groups))
    if len(openings) < 2:
        raise ValueError("Include at least two distinct openings for training and validation")
    random.Random(42).shuffle(openings)
    held = set(openings[: max(1, len(openings) // 10)])
    valid = np.repeat([key in held for key in groups], [len(row) for row in rows])
    data = torch.from_numpy(np.concatenate(rows)).to(device)
    print(f"Openings: {len(openings)} ({len(held)} held out), train: {sum(~valid)}, valid: {sum(valid)}")
    return data, torch.from_numpy(valid).to(device)


def restore(net, record):
    for layer, (rows, cols, encoded) in zip((net[0], net[3], net[6]), record["layers"], strict=True):
        values = np.frombuffer(base64.b64decode(encoded), dtype="<f4").copy()
        matrix = torch.from_numpy(values.reshape(rows, cols + 1))
        layer.weight.copy_(matrix[:, :-1])
        layer.bias.copy_(matrix[:, -1])


def export(net, name, offset):
    layers = []
    for layer in (net[0], net[3], net[6]):
        matrix = torch.cat((layer.weight, layer.bias[:, None]), dim=1)
        raw = matrix.detach().cpu().numpy().astype("<f4").tobytes()
        layers.append([layer.out_features, layer.in_features, base64.b64encode(raw).decode("ascii")])
    return dict(id=name, offset=offset.tolist(), layers=layers)


def backup(target, score, end, lam):
    # A terminal row cuts the link to the next seat, even at the end of a batch.
    future = target
    for _ in range(18):
        future = torch.where(end, score, ((1 - lam) * target + lam * future).roll(-1))
    return future


def fit(spec, data, valid, initial, epochs):
    name, width, drop, lam = spec
    device = data.device
    rounds, first, end = data[:, 0].long(), data[:, 1].bool(), data[:, 2].bool()
    vp, score, x = data[:, 3], data[:, 4], data[:, 5:]
    train = (~valid).nonzero().flatten()
    net = nn.Sequential(
        nn.Linear(392, width),
        nn.ReLU(),
        nn.Dropout(drop),
        nn.Linear(width, 112),
        nn.ReLU(),
        nn.Dropout(drop / 2),
        nn.Linear(112, 1),
    )
    if initial:
        with torch.no_grad():
            restore(net, initial)
        offset = torch.tensor(initial["offset"], device=device)
    else:
        # Fit a score baseline using only training seats at the start of each round.
        offset = torch.stack([(score - vp)[~valid & first & (rounds == r)].mean() for r in range(6)])
    net.to(device)
    opt = torch.optim.AdamW(net.parameters(), lr=0.00025 if initial else 0.00048, weight_decay=0.012)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs, eta_min=0.00004)

    @torch.no_grad()
    def estimate():
        net.eval()
        raw = torch.cat([net(batch).flatten() for batch in x.split(8192)])
        return raw * 20 + offset[rounds] + vp

    target = estimate()
    best, saved = float("inf"), None
    for epoch in range(1, epochs + 1):
        y = (backup(target, score, end, lam) - vp - offset[rounds]) / 20
        net.train()
        shuffled = train[torch.randperm(len(train), device=device)]
        for idx in shuffled.split(2048):
            loss = F.smooth_l1_loss(net(x[idx]).flatten(), y[idx], beta=0.65, reduction="none")
            opt.zero_grad(set_to_none=True)
            (loss * (1 + 1.2 * first[idx])).mean().backward()
            nn.utils.clip_grad_norm_(net.parameters(), 1.0, error_if_nonfinite=True)
            opt.step()
        schedule.step()
        prediction = estimate()
        target.lerp_(prediction, 0.38)
        mae = (prediction[valid] - score[valid]).abs().mean().item()
        print(f"{name} epoch {epoch:02d} | validation MAE {mae:.4f} points")
        if mae < best:
            best, saved = mae, export(net, name, offset)
    if saved is None:
        raise ValueError("No finite validation score")
    return saved


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path, help="JSONL with one complete trajectory per line")
    parser.add_argument("--init", default=str(ROOT / "weights.json"), help="Weight file or 'scratch'")
    parser.add_argument("--out", type=Path, default=Path("tuned.json"))
    parser.add_argument("--epochs", type=int, default=16)
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    args = parser.parse_args()
    if args.epochs < 1 or args.out.exists():
        parser.error("Use positive epochs and a new output path")
    torch.manual_seed(416911)
    torch.set_num_threads(1)
    data, valid = dataset(args.data, args.device)
    init = (
        None if args.init == "scratch" else {m["id"]: m for m in json.loads(Path(args.init).read_text())}
    )
    models = [
        fit(spec, data, valid, init[spec[0]] if init is not None else None, args.epochs)
        for spec in MODELS
    ]
    with args.out.open("x", encoding="utf8") as stream:
        json.dump(models, stream, separators=(",", ":"))
    print("Saved", args.out)


if __name__ == "__main__":
    main()
