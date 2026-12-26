"""Принимает готовые рисунки в assets и собирает список рисунков src/ui/art/manifest.ts.

python tools/art/collect.py <папка художников>   забрать новое из cast, scenes, extra и пересобрать список
python tools/art/collect.py                      только пересобрать список по папке assets

Из meta.json рядом с рисунками берутся eyes, face, focus (доли листа или пиксели), looksRight и head (доли листа).
"""
import json
import re
import sys
from io import BytesIO
from pathlib import Path

from PIL import Image

sys.stdout.reconfigure(encoding="utf8")
ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "assets"
WHO = "claude|codex|agy"
# Имя файла -> событие, папка, допустимая пропорция, предел ширины. Незнакомое имя не принимаем: его никто не покажет.
RULES = [
    (r"(reina|akira|iris)-(idle|speak|think|object|concede|shock)(-[b-z])?", "pose", "cast", (0.65, 0.68), 1024),
    (r"iris-(cable|loupe)", "tool", "cast", (0.65, 0.68), 1024),
    (r"raven(-gavel|-verdict|-speak|-wait|-tilt|-wings)?", "judge", "cast", (0.98, 1.02), 1254),
    (r"hall-back(-\d+)?", "hall", "bg", (1.48, 1.52), 2496),
    (r"(title-bg|verdict-bg|evidence-desk|panel-server)", "screen", "bg", (1.4, 1.9), 2496),
    (rf"(inv|lull)-({WHO})(-[b-m])?", "wait", "scene", (1.6, 3.2), 3400),
    (rf"claim-({WHO})(-[b-h])?", "claim", "scene", (1.6, 1.95), 1920),
    (r"clash-(claude-codex|claude-agy|codex-agy)(-[b-h])?", "objection", "scene", (1.6, 1.95), 1920),
    (rf"concede-({WHO})(-[b-h])?", "concession", "scene", (1.6, 1.95), 1920),
    (r"lab-\d(-[b-h])?", "test", "scene", (1.6, 1.95), 1920),
    (r"verdict-(confirmed|refuted|insufficient|contested|blocked)(-[b-h])?", "verdict", "scene", (1.6, 1.95), 1920),
    (rf"verdict-fixed-({WHO})(-[b-h])?", "patch", "scene", (1.6, 1.95), 1920),
    (r"raven-gavel-close", "verdict", "scene", (1.6, 1.95), 1920),
    (r"patch-verified(-[b-h])?", "patch", "scene", (1.6, 1.95), 1920),
    (r"closed(-[b-h])?", "closed", "scene", (1.6, 1.95), 1920),
    (r"open-(trio|claude-codex|claude-agy|codex-agy)(-[b-h])?", "open", "scene", (1.6, 1.95), 1920),
    (rf"maintain-({WHO})(-[b-h])?", "maintain", "scene", (1.6, 1.95), 1920),
    (rf"agree-({WHO})(-[b-h])?", "support", "scene", (1.6, 1.95), 1920),
    (r"probe-(failed|passed)(-[b-h])?", "result", "scene", (1.6, 1.95), 1920),
    (r"misquote(-[b-h])?", "dropped", "scene", (1.6, 1.95), 1920),
    (r"recess(-trio)?(-[b-h])?", "pause", "scene", (1.6, 1.95), 1920),
    (rf"lost-seat(-({WHO}))?(-[b-h])?", "lost", "scene", (1.6, 1.95), 1920),
    (r"archive-\d+", "archive", "scene", (1.6, 1.95), 1920),
    (r"raven-throne(-[b-h])?", "empty", "scene", (1.6, 1.95), 1920),
    (r"title-\d+", "title", "scene", (1.6, 1.95), 1920),
    (rf"eyes-({WHO}|raven)-[a-z]", "eyes", "scene", (1.7, 2.7), 2016),
    (r"ev-(clock|key|chain|scale|door|box)", "prop", "scene", (0.95, 1.05), 512),
]
# Лицо героя на листе по умолчанию: центр головы и во сколько раз лист шире неё; глаза и подъём от глаз к центру.
HERO = {
    "reina": ([0.53, 0.215, 2.05], [0.52, 0.27], 0.045),
    "akira": ([0.5, 0.245, 2.0], [0.53, 0.327], 0.08),
    "iris": ([0.6, 0.235, 2.3], [0.62, 0.25], 0.015),
}
problems = []


def rule(name):
    return next((r for r in RULES if re.fullmatch(r[0], name)), None)


def read_meta(folder):
    f = folder / "meta.json"
    return json.loads(f.read_text("utf8")) if f.exists() else {}


def point(v, w, h):
    """[x, y], {x, y} или пара глаз; пиксели и доли. Пара сводится к середине."""
    if isinstance(v, dict):
        v = [v["x"], v["y"]] if "x" in v else list(v.values())
    if not v:
        return None
    if isinstance(v[0], (list, dict)):
        pts = [point(p, w, h) for p in v]
        return [round(sum(c) / len(pts), 4) for c in zip(*pts)]
    x, y = float(v[0]), float(v[1])
    if x > 1.5 or y > 1.5:
        x, y = x / w, y / h
    return [round(x, 4), round(y, 4)] if 0 <= x <= 1 and 0 <= y <= 1 else None


def readable(f):
    try:
        with Image.open(f) as img:
            img.load()
        return True
    except Exception:
        return False


def take(src):
    """Копирует новые рисунки. Битый, чужой пропорции или без прозрачности файл остаётся у художника."""
    got = 0
    for sub in ("cast", "scenes", "extra"):
        folder = src / sub
        if not folder.is_dir():
            continue
        meta = read_meta(folder)
        for f in sorted(folder.iterdir()):
            if f.suffix not in (".webp", ".png"):
                continue
            r = rule(f.stem)
            if not r:
                problems.append(f"{f.name}: имя не связано ни с одним событием")
                continue
            _, _, home, (lo, hi), limit = r
            # Художник может дописывать файл прямо сейчас: проверяем и кладём одни и те же байты.
            try:
                raw = f.read_bytes()
                img = Image.open(BytesIO(raw))
                img.load()
            except Exception as e:
                problems.append(f"{f.name}: не читается ({e})")
                continue
            if not lo <= img.width / img.height <= hi:
                problems.append(f"{f.name}: пропорция {img.width}x{img.height} не подходит")
                continue
            if (home == "cast" or r[1] == "prop") and (img.mode != "RGBA" or img.getchannel("A").getextrema()[0] > 0):
                problems.append(f"{f.name}: фон не вырезан")
                continue
            out = ASSETS / home / f"{f.stem}.webp"
            out.parent.mkdir(parents=True, exist_ok=True)
            if not out.exists() or f.stat().st_mtime > out.stat().st_mtime or not readable(out):
                if f.suffix == ".webp" and img.width <= limit:
                    out.write_bytes(raw)
                else:
                    if img.width > limit:
                        img = img.resize((limit, round(img.height * limit / img.width)), Image.LANCZOS)
                    img.save(out, quality=90, alpha_quality=100, method=6)
                got += 1
                print("+", out.relative_to(ROOT).as_posix())
            if f.stem in meta:
                mine = read_meta(out.parent)
                mine[f.stem] = {**mine.get(f.stem, {}), **meta[f.stem]}
                (out.parent / "meta.json").write_text(json.dumps(mine, indent=1, ensure_ascii=False), "utf8")
    return got


def entry(home, name, info, w, h):
    out = {"w": w, "h": h, "on": rule(name)[1]}
    eyes = point(info.get("eyes"), w, h)
    hero = HERO.get(name.split("-")[0]) if home == "cast" else None
    if hero:
        face, usual, lift = hero
        out["face"] = info.get("face") or ([eyes[0], round(eyes[1] - lift, 4), face[2]] if eyes else face)
        out["eyes"] = eyes or usual
        if "looksRight" in info:
            out["right"] = bool(info["looksRight"])
    elif home == "scene":
        out["focus"] = next((p for k in ("focus", "point", "interest", "poi") if (p := point(info.get(k), w, h))), eyes) or [0.5, 0.5 if name.startswith("eyes") else 0.4]
        if "head" in info:
            out["head"] = info["head"]
    return out


if len(sys.argv) > 1:
    print("новых:", take(Path(sys.argv[1])))
rows = []
for home in ("bg", "cast", "scene"):
    folder = ASSETS / home
    if not folder.is_dir():
        continue
    meta = read_meta(folder)
    for f in sorted(folder.glob("*.webp")):
        if not rule(f.stem):
            problems.append(f"assets/{home}/{f.name}: имя не связано ни с одним событием")
            continue
        if not readable(f):
            problems.append(f"assets/{home}/{f.name}: файл битый, показан не будет")
            continue
        with Image.open(f) as img:
            rows.append(f"  '{home}/{f.stem}': {json.dumps(entry(home, f.stem, meta.get(f.stem, {}), *img.size))},")
out = ROOT / "src/ui/art/manifest.ts"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(
    "// Собран tools/art/collect.py по папке assets. Руками не править: test/art.test.ts сверяет его с файлами.\n"
    "export interface Art {\n  w: number;\n  h: number;\n  /** К какому событию относится рисунок. */\n  on: string;\n"
    "  /** Середина между глазами, доли листа. */\n  eyes?: readonly [number, number];\n  /** Центр головы и во сколько раз лист шире неё. */\n  face?: readonly [number, number, number];\n"
    "  /** Голова повёрнута вправо. Не указано — как у героя обычно: Ирис вправо, остальные влево. */\n  right?: boolean;\n"
    "  /** Точка интереса сцены: к ней идёт наезд, её не срезает кадр. */\n  focus?: readonly [number, number];\n"
    "  /** Картина ожидания (лист широкий, его делает widen.py): макушка и подбородок по высоте и место лица по ширине кадра. Нет у крупных планов глаз. */\n  head?: readonly [number, number, number];\n}\n\n"
    "export const ART: Readonly<Record<string, Art>> = {\n" + "\n".join(rows) + "\n};\n", "utf8", newline="\n")
print("в списке:", len(rows))
for p in problems:
    print("!", p)
