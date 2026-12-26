"""Значок приложения из рисунка ворона. python tools/art/icon.py"""
from pathlib import Path

from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[2]
raven = Image.open(root / "assets/cast/raven.webp").convert("RGBA")
x0, y0, x1, y1 = raven.getchannel("A").getbbox()
# Голова с короной занимает правый верхний угол рисунка.
side = int((x1 - x0) * 0.62)
head = raven.crop((x1 - side, y0, x1, y0 + side)).resize((980, 980), Image.LANCZOS)

S = 1024
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), 190, fill=255)
bg = Image.new("RGBA", (S, S), "#FF007F")
d = ImageDraw.Draw(bg)
d.polygon([(0, S), (0, 640), (S, 330), (S, S)], fill="#08090D")
d.line([(0, 640), (S, 330)], fill="#F5F0E6", width=22)
bg.alpha_composite(head, (0, 90))
icon = Image.new("RGBA", (S, S), (0, 0, 0, 0))
icon.paste(bg, (0, 0), mask)
icon.resize((512, 512), Image.LANCZOS).save(root / "resources/icon.png")
