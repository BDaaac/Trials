"""Увеличивает фон вдвое для крупных планов: убирает зерно генератора, сохраняет линии.

python tools/art/enlarge.py <исходный.png> <результат.webp>
"""
import sys

import cv2
import numpy as np
from PIL import Image

img = np.asarray(Image.open(sys.argv[1]).convert("RGB"))
smooth = cv2.fastNlMeansDenoisingColored(img, None, 7, 9, 5, 15)
# Линии возвращаем из оригинала: шум живёт на ровных местах, штрих — на перепадах.
gray = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY)
edge = cv2.morphologyEx(cv2.GaussianBlur(gray, (0, 0), 1.0), cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8))
mask = np.clip((cv2.GaussianBlur(edge, (0, 0), 1.0).astype(np.float32) - 18) / 40, 0, 1)[..., None]
clean = img * mask + smooth * (1 - mask)
big = cv2.resize(clean.astype(np.float32), None, fx=2, fy=2, interpolation=cv2.INTER_LANCZOS4)
sharp = big + 0.4 * (big - cv2.GaussianBlur(big, (0, 0), 1.6))
Image.fromarray(np.clip(sharp, 0, 255).astype(np.uint8)).save(sys.argv[2], quality=88, method=6)
print(big.shape)
