"""Offline retraining on a hash-verified, fixed set of OFL 1.1 fonts only."""

import hashlib
import io
import json
import platform
import random
import sys
from pathlib import Path

import cv2
import numpy as np
import onnx
import torch
from PIL import ImageFont
from PIL import __version__ as pil_version
from torch import nn

alphabet = [
    "'",
    "’",
    "‘",
    '"',
    "“",
    "”",
    "„",
    "¡",
    "!",
    "i",
    "l",
    "I",
    "í",
    "ï",
    "ì",
    "Œ",
    "Æ",
    "E",
    "œ",
    "æ",
    "e",
    "…",
    "...",
    "¿",
    "?",
    "|",
]


def normalize(gray):
    q = gray.astype("float32") / max(1, int(gray.max()))
    x, y, w, h = cv2.boundingRect((q > 0.38).astype("uint8"))
    if min(w, h) < 1:
        return np.zeros((24, 24), "float32")
    r = max(w, h)
    tw, th = [round(12 + 10 * sz / r) for sz in (w, h)]
    a = np.zeros((24, 24), "float32")
    tx = (24 - tw) // 2
    ty = (24 - th) // 2
    a[ty : ty + th, tx : tx + tw] = cv2.resize(q[y : y + h, x : x + w], (tw, th))
    return a


root = Path(__file__).resolve().parent
if len(sys.argv) != 3:
    raise SystemExit("train_marks.py <font directory> <new output.onnx>")
font_root = Path(sys.argv[1]).resolve(strict=True)
out = Path(sys.argv[2]).resolve()
if out.exists():
    raise FileExistsError(out)
seed = 317
torch.set_num_threads(3)
torch.manual_seed(seed)
torch.use_deterministic_algorithms(True)
cv2.setNumThreads(1)
rng = random.Random(seed)
lock = json.loads((root / "fonts.lock.json").read_bytes())
fonts = []
for family in lock["families"]:
    if lock["license"] != "OFL-1.1" or family["files"][0]["name"] != "OFL.txt":
        raise ValueError("Missing OFL license")
    for f in family["files"]:
        p = font_root / family["family"] / f["name"]
        if (
            not p.resolve().is_relative_to(font_root)
            or p.stat().st_size != f["bytes"]
            or hashlib.sha256(p.read_bytes()).hexdigest() != f["sha256"]
        ):
            raise ValueError(p.name)
        if not p.name.endswith(".ttf"):
            continue
        if "[" in p.name:
            fonts += [(p, 400), (p, 700)]
        else:
            fonts += [(p, None)]
print("training faces", len(fonts), flush=True)


def sample():
    for _ in range(20):
        for fpath, weight in fonts:
            size = rng.randrange(30, 81)
            font = ImageFont.truetype(
                str(fpath), size, layout_engine=ImageFont.Layout.BASIC
            )
            if weight:
                axes = font.get_variation_axes()
                font.set_variation_by_axes(
                    [
                        max(a["minimum"], min(a["maximum"], weight))
                        if a["name"] == b"Weight"
                        else a["default"]
                        for a in axes
                    ]
                )
            for i, ch in enumerate(alphabet):
                mask = font.getmask(ch, mode="L")
                a = np.array(mask).reshape(mask.size[::-1]).astype("uint8")
                h, w = a.shape
                if not min(h, w):
                    continue
                a = np.pad(a, 4)
                co = cv2.getRotationMatrix2D(
                    (w * 0.5 + 4, h * 0.5 + 4), rng.uniform(-3, 3), 1
                )
                co[0, 0] *= rng.uniform(0.9, 1.1)
                co[0, 2] += rng.uniform(-0.6, 0.6)
                co[1, 2] += rng.uniform(-0.6, 0.6)
                a = cv2.warpAffine(a, co, a.shape[::-1], flags=cv2.INTER_CUBIC)
                blur = rng.choice([0, 0.4, 0.6, 0.85, 1.15])
                if blur:
                    a = cv2.GaussianBlur(a, (7, 7), blur)
                if a.max() < 100:
                    continue
                yield normalize(a), i


data = list(sample())
print(len(data), flush=True)
X = torch.from_numpy(np.stack([x[0] for x in data]))[:, None, :, :]
y = torch.tensor([x[1] for x in data], dtype=torch.int64)
model = nn.Sequential(
    nn.Conv2d(1, 12, 3, 1, 1),
    nn.ReLU(),
    nn.MaxPool2d(2),
    nn.Conv2d(12, 24, 3, 1, 1),
    nn.ReLU(),
    nn.MaxPool2d(2),
    nn.Conv2d(24, 36, 3, 1, 1),
    nn.ReLU(),
    nn.Flatten(),
    nn.Linear(36 * 6 * 6, 48),
    nn.ReLU(),
    nn.Dropout(0.15),
    nn.Linear(48, len(alphabet)),
)
opt = torch.optim.AdamW(model.parameters(), lr=0.003)
n = int(0.9 * len(data))
for ep in range(14):
    model.train()
    for ix in torch.randperm(n).split(256):
        opt.zero_grad()
        loss = nn.functional.cross_entropy(model(X[ix]), y[ix])
        loss.backward()
        opt.step()
    model.eval()
    with torch.no_grad():
        pred = torch.cat([model(x).argmax(1) for x in X[n:].split(256)])
        print(ep, (pred == y[n:]).float().mean().item(), flush=True)
    if ep == 7:
        opt.param_groups[0]["lr"] = 0.0008
# When an ellipsis and three dots are optically ambiguous, use a small
# typographic prior for the single punctuation mark. Only this two-class
# decision uses that logit in the recognizer. Other decisions are unchanged.
with torch.no_grad():
    model[-1].bias[alphabet.index("…")] += float(np.log(1.25))
buffer = io.BytesIO()
torch.onnx.export(
    model,
    X[:1],
    buffer,
    opset_version=17,
    input_names=["patch"],
    output_names=["scores"],
    dynamo=False,
)
raw = buffer.getvalue()
onnx.checker.check_model(raw)
expected = json.loads((root / "manifest.json").read_bytes())["resources"]["marks.onnx"]
digest = hashlib.sha256(raw).hexdigest()
if len(raw) != expected["bytes"] or digest != expected["sha256"]:
    raise ValueError(f"Training output differs from the reviewed model ({digest})")
with out.open("xb") as file:
    file.write(raw)
print(
    {
        "python": platform.python_version(),
        "torch": torch.__version__,
        "numpy": np.__version__,
        "Pillow": pil_version,
        "opencv": cv2.__version__,
        "onnx": onnx.__version__,
        "size": len(raw),
        "sha256": digest,
    },
    flush=True,
)
