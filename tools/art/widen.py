"""Расширяет картины ожидания под широкое окно: чистый фон продолжается за край, каждый мазок и луч идёт дальше по своей прямой.

python tools/art/widen.py <папка с исходниками 16:9 и их meta.json> <heads.json> [имя ...]

heads.json: имя -> [макушка, подбородок, чистый фон слева, справа] в долях исходника; пятым числом высота, ниже которой линии у края не продолжаются (там предмет, а не мазок).
Сам исходник внутри широкого листа не меняется. В assets/scene кладётся webp, в meta.json — focus и head.
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SCENE = ROOT / "assets/scene"
# Самое широкое окно: ширина кадра к высоте места над табличкой
WIDE = 4.0
# Отличие от чистого фона: ниже него сетка и зерно, выше — мазок или луч
INK = 11


def smooth(v, s):
    return cv2.GaussianBlur(np.asarray(v, np.float64).reshape(len(v), -1), (1, 2 * int(3 * s) + 1), sigmaX=1, sigmaY=s)


def paper(strip):
    """Цвет чистого фона по строкам: без мазков, с плавным переходом сверху вниз."""
    h = len(strip)
    # Начинаем с самого края: дальше от него полосу могут занимать лучи
    flat = strip[: int(h * 0.7), -40:].reshape(-1, 3)
    mid = np.median(flat, 0)
    for _ in range(4):
        near = np.abs(strip - mid).max(2) < 16
        if near.sum() < 200:
            break
        mid = np.median(strip[near], 0)
    n, total = near.sum(1).astype(float), (strip * near[..., None]).sum(1)
    k = h * 0.12
    part, soft = smooth(n, k), smooth(total, k)
    lean = part.max() * 0.05
    return (soft + mid * lean) / (part + lean)


def slope(gray, x0, y0, half):
    """Наклон границы, которая выходит за правый край в строке y0: идём по ней вглубь и уточняем."""
    h, w = gray.shape
    gx, gy = cv2.Sobel(gray, cv2.CV_32F, 1, 0), cv2.Sobel(gray, cv2.CV_32F, 0, 1)
    yy, xx = np.mgrid[0:h, 0:w]
    s = 0.0
    for depth, r in ((40, half + 14), (90, half + 8), (180, half + 6), (260, half + 5)):
        band = (np.abs(yy - (y0 - s * (w - 1 - xx))) < r) & (xx > max(x0, w - depth))
        a, b = gx[band], gy[band]
        keep = np.abs(b) > 0.7 * np.abs(a)
        if (b[keep] ** 2).sum() < 1:
            return s
        s = float(np.clip(-(a[keep] * b[keep]).sum() / (b[keep] ** 2).sum(), -1, 1))
    return s


def lines(edge, base):
    """Отрезки края, где лежит мазок или луч."""
    on = (np.abs(edge - base).max(1) > INK).astype(np.uint8).reshape(-1, 1)
    on = cv2.morphologyEx(on, cv2.MORPH_CLOSE, np.ones((13, 1), np.uint8)).ravel()
    out, start = [], None
    for y, v in enumerate(np.append(on, 0)):
        if v and start is None:
            start = y
        elif not v and start is not None:
            if y - start > 5:
                out.append((start, y - 1))
            start = None
    return out


def extend(img, add, free, floor=1.0):
    """Добавляет add столбцов справа."""
    h, w = img.shape[:2]
    src = img.astype(np.float32)
    n = max(24, int(free * w))
    strip = src[:, w - n:]
    base = paper(strip)
    # Фон: зеркало чистой полосы, где мазки и лучи закрыты ровным цветом
    back = np.abs((np.arange(1, add + 1) + n) % (2 * n) - n)
    grain = src[:, w - 1 - back] - base[:, None]
    calm = (np.abs(cv2.GaussianBlur(grain, (0, 0), 1.2)).max(2) < INK * 0.8).astype(np.float32)
    if floor < 1:
        calm[int(floor * h):] = 0
        # Предмет, срезанный краем листа, последние столбцы тает в фоне
        wide, low = 150, h - int(np.argmin((np.abs(img[::-1, w - 5:].astype(np.float32).mean(1) - img[h - 40:, w - 5:].reshape(-1, 3).mean(0)).max(1) < 26)))
        ramp = np.zeros((h, wide), np.float32)
        ramp[int(floor * h):low] = np.linspace(0, 1, wide) ** 1.4
        img = img.copy()
        img[:, w - wide:] = (src[:, w - wide:] + (base[:, None] - src[:, w - wide:]) * ramp[..., None]).round()
    calm = cv2.GaussianBlur(cv2.erode(calm, np.ones((9, 9), np.uint8)), (0, 0), 2)
    out = base[:, None] + grain * calm[..., None]

    gray = cv2.GaussianBlur(cv2.cvtColor(img, cv2.COLOR_RGB2GRAY).astype(np.float32), (0, 0), 1.6)[:, w - max(n, 270):]
    edge = cv2.GaussianBlur(src[:, w - 5:], (0, 0), 1.5).mean(1)
    d = np.arange(1, add + 1, dtype=np.float32)
    yy = np.arange(h, dtype=np.float32)[:, None]
    for y0, y1 in lines(edge, base):
        if (y0 + y1) / 2 > floor * h and y1 < h - 4:
            continue
        if floor < 1 and y1 > h - 4:
            # Стол: от нижнего края вверх, пока цвет тот же; предмет на столе остаётся в исходном кадре
            same = np.abs(edge[y0:y1 + 1] - np.median(edge[h - 40:], 0)).max(1) < 26
            y0 = y1 - int(np.argmin(same[::-1])) if not same.all() else y0
        thin = y1 - y0 < 26
        a = b = slope(gray, 0, (y0 + y1) / 2, (y1 - y0) / 2) if thin else None
        if not thin:
            a, b = slope(gray, 0, y0, 4), slope(gray, 0, y1, 4)
            # Стол или книга уходит за нижний край листа: видна только одна сторона
            a, b = (a, a) if y1 > h - 4 else (b, b) if y0 < 3 else (a, b)
            # Рваный край мазка обманывает: стороны почти параллельны
            mean, gap = (a + b) / 2, np.clip((b - a) / 2, -0.12, 0.12)
            a, b = mean - gap * 0.6, mean + gap * 0.6
        if y0 < 3:
            a = min(a, 0) if thin else a
        if floor < 1 and y1 > h - 4:
            a = b = 0.0
        up, low = y0 + a * d, y1 + b * d
        # Берём краску вдоль самого мазка: туда и обратно по чистой полосе
        reach = min(n, 260)
        fold = np.abs((d + reach) % (2 * reach) - reach)
        t = (yy - up) / np.maximum(low - up, 1)
        sy = (y0 - a * fold) + t * ((y1 - y0) + (a - b) * fold)
        ink = cv2.remap(src, np.broadcast_to((w - 1 - fold).astype(np.float32), sy.shape).copy(), sy.astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        tone = edge[y0:y1 + 1]
        if np.abs(tone - base[y0:y1 + 1]).max(1).mean() < 45 and y1 < h - 4:
            # Луч: ровный цвет без фактуры, соседние предметы в него не попадают
            ink = np.broadcast_to(np.median(tone, 0).astype(np.float32), ink.shape)
        pad = 7
        inside = np.clip(np.minimum(yy - up + pad, low + pad - yy) / 4, 0, 1) * np.clip((low - up) / 4, 0, 1)
        if y0 < 3:
            inside = np.where(yy < (up + low) / 2, np.clip((low - up) / 4, 0, 1), inside)
        if y1 > h - 4:
            inside = np.where(yy > (up + low) / 2, np.clip((low - up) / 4, 0, 1), inside)
        out = out + (ink - out) * inside[..., None]
    return np.concatenate([img, np.clip(out, 0, 255).round().astype(np.uint8)], 1)


def widen(img, head):
    top, chin, left, right = head[:4]
    floor = head[4] if len(head) > 4 else 1.0
    h, w = img.shape[:2]
    more = max(0, round(h * WIDE * (chin - top)) - w)
    l = round(more * left / (left + right))
    if l:
        img = extend(img[:, ::-1].copy(), l, left, floor)[:, ::-1].copy()
    if more - l:
        img = extend(img, more - l, right, floor)
    return img, l


if __name__ == "__main__":
    src, heads = Path(sys.argv[1]), json.loads(Path(sys.argv[2]).read_text("utf8"))
    meta, was = json.loads((SCENE / "meta.json").read_text("utf8")), json.loads((src / "meta.json").read_text("utf8"))
    for name in sys.argv[3:] or heads:
        head = heads[name]
        img = np.asarray(Image.open(src / f"{name}.webp").convert("RGB"))
        h, w = img.shape[:2]
        out, l = widen(img, head)
        Image.fromarray(out).save(SCENE / f"{name}.webp", quality=90, method=6)
        x, y = was[name]["focus"]
        x, y = (x, y) if x <= 1.5 and y <= 1.5 else (x / w, y / h)
        meta[name] = {**meta[name], "focus": [round((x * w + l) / out.shape[1], 4), round(y, 4)], "head": [head[0], head[1], round(x, 4)]}
    (SCENE / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), "utf8")
