"""Вырезает персонажей с зелёного фона и сохраняет графику приложения.

python tools/art/cut.py <папка с результатами gen.mjs> assets
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

src, dst = Path(sys.argv[1]), Path(sys.argv[2])
CAST = ("reina", "akira", "iris", "raven")


def key(img: Image.Image) -> Image.Image:
    rgb = np.asarray(img.convert("RGB")).astype(np.float32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    # Контур наклейки белый, поэтому на краю доля зелёного равна g - max(r, b).
    alpha = np.clip(1 - np.clip(g - np.maximum(r, b), 0, 255) / 235, 0, 1)
    alpha[alpha < 0.12] = 0
    alpha[alpha > 0.93] = 1
    # Соринки генератора вокруг фигуры.
    n, labels, stats, _ = cv2.connectedComponentsWithStats((alpha > 0).astype(np.uint8), connectivity=8)
    big = stats[1:, cv2.CC_STAT_AREA].max()
    for i in range(1, n):
        if stats[i, cv2.CC_STAT_AREA] < big * 0.004:
            alpha[labels == i] = 0
    a = np.maximum(alpha, 1e-3)[..., None]
    clean = np.clip((rgb - (1 - alpha[..., None]) * np.array([0, 255, 0], np.float32)) / a, 0, 255)
    edge = (alpha > 0) & (alpha < 1)
    clean[..., 1] = np.where(edge, np.minimum(clean[..., 1], np.maximum(clean[..., 0], clean[..., 2])), clean[..., 1])
    return Image.fromarray(np.dstack([clean, alpha * 255]).astype(np.uint8), "RGBA")


(dst / "cast").mkdir(parents=True, exist_ok=True)
(dst / "bg").mkdir(parents=True, exist_ok=True)
meta_file = dst / "cast" / "meta.json"
meta = json.loads(meta_file.read_text("utf8")) if meta_file.exists() else {}
for folder in sorted(p for p in src.iterdir() if p.is_dir()):
    name = folder.name
    png = folder / f"{name}.png"
    is_cast = name.split("-")[0] in CAST
    done = dst / ("cast" if is_cast else "bg") / f"{name}.webp"
    if not png.exists() or ((name in meta or not is_cast) and done.exists() and done.stat().st_mtime > png.stat().st_mtime):
        continue
    img = Image.open(png)
    if is_cast:
        cut = key(img)
        cut.save(dst / "cast" / f"{name}.webp", quality=90, alpha_quality=100, method=6)
        x0, y0, x1, y1 = cut.getchannel("A").getbbox()
        old = meta.get(name, {})
        meta[name] = {**old, "w": cut.width, "h": cut.height, "box": [x0, y0, x1, y1]}
    else:
        img.convert("RGB").save(dst / "bg" / f"{name}.webp", quality=90, method=6)
meta_file.write_text(json.dumps(meta, indent=1), "utf8")
print(len(meta), "спрайтов")
