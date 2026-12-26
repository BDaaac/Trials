# Звуки событий: записи ElevenLabs и дерева с металлом (source/metal-wood.zip, CC0) вместе с нотами из ре минора. Кнопки, голоса и пауза посчитаны из формул.
import subprocess
from functools import lru_cache
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from scipy.signal import fftconvolve

from synth import SR, band, fade, hit, midi, noise, pan, pizz, rhodes, rng, room, secs, stack, upright


def mix(d, items, wet=0.0, t60=1.2, name='hall', dark=4200):
    """items: (секунда, звук, громкость, панорама)."""
    out = np.zeros((2, int(d * SR)))
    for at, y, g, side in items:
        y = pan(y, side) if y.ndim == 1 else y
        i = int(at * SR)
        k = min(y.shape[1], out.shape[1] - i)
        out[:, i:i + k] += y[:, :k] * g
    if wet:
        r = fftconvolve(out, room(t60, dark, .012, name), axes=1)[:, :out.shape[1]]
        out = out + wet * r
    return fade(out, .0004, min(.12, d * .25))


def chord(play, names, d, v):
    xs = [play(midi(n), d, v) for n in names.split()]
    xs = [pan(x, (i - len(xs) / 2) * .22) if x.ndim == 1 else x for i, x in enumerate(xs)]
    out = np.zeros((2, max(x.shape[1] for x in xs)))
    for x in xs:
        out[:, :x.shape[1]] += x
    return out


def sweep(d, f1, f2, q, *key, shape=lambda r: np.sin(np.pi * r) ** 1.5):
    """Шум, у которого полоса едет: взмах, мазок, шторка."""
    n = int(d * SR)
    x = rng('sweep', d, f1, f2, *key).standard_normal((2, n))
    out, r = np.zeros((2, n)), np.arange(n) / n
    steps = 14
    for i in range(steps):
        c = f1 * (f2 / f1) ** (i / (steps - 1))
        w = np.maximum(0, 1 - np.abs(r * (steps - 1) - i))
        out += band(x, c / (1 + q), c * (1 + q)) * np.sqrt(w)
    return fade(out * shape(r), .003, .02)


def wood(f=1.0, v=1.0):
    """Короткий деревянный удар для кнопок."""
    return stack(1.0 * hit(.30, 235 * f, 96 * f, 48, 13), .55 * hit(.10, 1010 * f, 720 * f, 70, 42), .32 * hit(.07, 1840 * f, 1650 * f, 70, 60),
                 .20 * hit(.22, 430 * f, 405 * f, 20, 19), .55 * noise(.035, 900, 6500, 120, 'wood', f)) * v


def paper(d=.16, *key):
    y = noise(d, 1400, 9000, 20, 'paper', *key)
    return y * (.6 + .4 * np.sign(np.sin(2 * np.pi * 63 * secs(d) + np.sin(2 * np.pi * 17 * secs(d)))))


# Голос реплики: мягкая короткая нота. Высоты взяты из ре минора, поэтому печать не спорит с музыкой
VOICES = {
    'claude': (('D5', 'F5', 'C5'), .30, 34), 'codex': (('D4', 'A3', 'C4'), .42, 30), 'agy': (('A5', 'G5', 'D5'), .22, 40),
    'court': (('D3', 'F3', 'A2'), .60, 26), 'runner': (('D6', 'A5', 'D6'), .10, 70),
}


def blip(who, i):
    names, warm, dec = VOICES[who]
    t = secs(.085)
    w = 2 * np.pi * 440 * 2 ** ((midi(names[i]) - 69) / 12) * t
    y = (np.sin(w) + warm * np.sin(2 * w) * np.exp(-t * 40) + .3 * warm * np.sin(3 * w) * np.exp(-t * 70)) * np.exp(-t * dec)
    return pan(fade(y, .005, .03) * .5, 0)


def tick(note, d=.09, dec=60, n=.10):
    """Мягкий щелчок с высотой: кнопки и переключатели."""
    t = secs(d)
    w = 2 * np.pi * 440 * 2 ** ((midi(note) - 69) / 12) * t
    return pan(fade(np.sin(w) * np.exp(-t * dec) + n * noise(d, 1200, 4500, 220, 'ui', note), .002, .03) * .4, 0)


def keys(notes, step=.0, d=1.0, v=.45):
    """Ноты электропиано, по очереди или вместе. Все из ре минора."""
    items = [(i * step, rhodes(midi(n), d, v), .7, (i - len(notes.split()) / 2) * .16) for i, n in enumerate(notes.split())]
    return mix(d + .4 + step * len(items), items)


def low(note, d=1.2, v=.8):
    return pan(upright(midi(note), d, v), 0)


def strings(notes, d=.35, v=.7):
    return chord(pizz, notes, d, v)


# ——— Записи дерева и металла ———

PACK = Path(__file__).parent / 'source/metal-wood.zip'


@lru_cache(None)
def load(name):
    """Запись из набора: моно, тишина в начале срезана, пик 1."""
    with ZipFile(PACK) as z:
        raw = z.read(name + '.ogg')
    x = np.frombuffer(subprocess.run(['ffmpeg', '-v', 'error', '-i', '-', '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], input=raw, capture_output=True, check=True).stdout, '<f4').astype(float)
    top = np.abs(x).max()
    return x[max(0, np.argmax(np.abs(x) > top * .02) - 48):] / top


@lru_cache(None)
def echo(sec, cut):
    """Гул помещения."""
    n = int(sec * SR)
    ir = band(rng('echo', sec, cut).standard_normal((2, n)), None, cut) * np.exp(-6.9 * np.arange(n) / SR / sec)
    ir[:, :int(.012 * SR)] *= .15
    return ir / np.sqrt((ir ** 2).sum(axis=1, keepdims=True))


HALL, SMALL = (2.1, 2200), (.8, 3000)
# Звуки ElevenLabs: из какой секунды по какую брать. Лишние удары в записи отрезаны
ELEVEN = {'gavel': (0, 2.5), 'impact': (.26, 2.0), 'papers': (.90, 1.2), 'doors': (.20, 3.0), 'book': (1.33, 2.5), 'machine': (0, 1.55)}


@lru_cache(None)
def eleven(name):
    a, b = ELEVEN[name]
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(Path(__file__).parent / f'source/eleven/fx-{name}.mp3'), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, '<f4').astype(float)[int(a * SR):int(b * SR)]
    return fade(x / np.abs(x).max(), .002, .12)


# событие: (помещение, доля гула, срез верха, пик в дБ, [(запись, задержка, скорость, громкость)], [(нота или аккорд, задержка, громкость)])
# Удар говорит, что случилось, ноты связывают его с музыкой. Громче всех молоток и первое возражение, остальное держится под репликами.
REAL = {
    'gavel': (HALL, .30, 7000, -4, [('11:gavel', 0, 1, 1)], [(lambda: low('D2', 1.4), .01, .30)]),
    'open': (HALL, .30, 5000, -9, [('11:doors', 0, 1, 1)], [(lambda: keys('D3 A3 F4', .16, 1.8, .4), .9, .45)]),
    'closing': (HALL, .30, 5000, -9, [('11:book', 0, 1, 1)], [(lambda: keys('F3 C4 A4 E5', .11, 1.9, .42), .18, .55)]),
    'claim': (HALL, .22, 6500, -8, [('11:papers', 0, 1, 1)], [(lambda: strings('D3 A3', .4), .01, .55)]),
    'objection': (HALL, .28, 7000, -5, [('11:impact', 0, 1, 1)], [(lambda: strings('D3 F3 A3 D4', .45, .85), .02, .60), (lambda: low('D2', 1.0), .02, .35)]),
    'trial': (HALL, .24, 5000, -10, [('11:machine', 0, 1, 1)], [(lambda: low('D2', 1.2), .04, .40)]),
    'failed': (HALL, .28, 4200, -9, [('wood_hit_09', 0, .7, 1)], [(lambda: low('D2', 1.4), .01, .55), (lambda: keys('D3 Ab3 C4', .0, 1.2, .4), .05, .50)]),
    'lost': (HALL, .30, 1800, -14, [('metal_slam_01', 0, .55, 1)], [(lambda: keys('A3 Ab3', .22, .9, .35), .08, .45)]),
    'patch': (SMALL, .20, 5000, -14, [('hammer_02', 0, .95, .7), ('hammer_03', .24, 1, .7)], [(lambda: keys('D4 F4', .24, .7, .4), .02, .60)]),
    'verified': (HALL, .24, 6000, -11, [('wood_hammer_01', 0, 1, 1), ('11:papers', .01, 1, .5)], [(lambda: keys('D4 A4 D5 F5', .085, 1.3, .42), .10, .65)]),
    'rejected': (HALL, .24, 3800, -11, [('wood_slam_04', 0, .8, 1)], [(lambda: strings('D3 Ab3', .45), .02, .55)]),
    'crack': (HALL, .24, 5000, -10, [('wood_cracking_04', 0, .85, 1), ('metal_spring_01', .05, 1.3, .25)], []),
}


def real(name):
    where, wet, top, _, parts, tones = REAL[name]
    items = []
    for f, at, speed, g in parts:
        x = eleven(f[3:]) if f.startswith('11:') else load(f)
        y = np.interp(np.arange(0, len(x) - 1, speed), np.arange(len(x)), x)
        items.append((int(at * SR), pan(band(y, None, top), 0) * g))
    for play, at, g in tones:
        y = play()
        items.append((int(at * SR), y / np.abs(y).max() * g * np.abs(items[0][1]).max()))
    dry = np.zeros((2, max(i + y.shape[1] for i, y in items)))
    for i, y in items:
        dry[:, i:i + y.shape[1]] += y
    out = np.stack([fftconvolve(d, c) for d, c in zip(dry, echo(*where))]) * wet
    out[:, :dry.shape[1]] += dry
    # Хвост тише 50 дБ от пика не слышен под музыкой
    loud = np.abs(out).max(axis=0)
    return fade(band(out[:, :np.nonzero(loud > loud.max() * .003)[0][-1]], 30), .001, .15)


# имя: (как звучит, пик в дБ). Пик задаёт место звука в общей иерархии.
FX = {
    **{n: ((lambda n=n: real(n)), v[3]) for n, v in REAL.items()},
    # Частые события: только ноты, тихо
    'stage': (lambda: mix(1.9, [(0, keys('A4 D5', .14, 1.0, .35), 1, 0)], .25), -18),
    'support': (lambda: mix(1.5, [(0, keys('A4 D5', .10, .8, .42), 1, 0)], .18), -16),
    'concession': (lambda: mix(1.8, [(0, keys('A4 F4 D4', .15, .9, .36), 1, 0), (0, paper(.2, 'fold'), .10, 0)], .20), -16),
    'step': (lambda: mix(.6, [(0, strings('A4', .18, .5), 1, 0)], .12, .6), -22),
    'passed': (lambda: mix(1.7, [(0, keys('D4 A4 D5', .09, .9, .42), 1, 0)], .20), -14),
    'dropped': (lambda: mix(.7, [(0, paper(.22, 'drop'), .7, -.1), (.13, paper(.14, 'drop2'), .5, .2)], .10), -20),
    'wipe': (lambda: mix(.55, [(0, sweep(.42, 500, 1700, .6, 'wipe'), 1, 0)], .08, .8), -23),
    'pause': (lambda: mix(1.1, [(0, keys('D4 A3', .11, .4, .4), 1, 0)], .16), -19),
    'resume': (lambda: mix(1.1, [(0, keys('A3 D4', .11, .4, .4), 1, 0)], .16), -19),
    'halt': (lambda: mix(2.2, [(0, chord(rhodes, 'D3 F3 C4', 1.4, .5), .7, 0), (0, low('D2', 1.2), .5, 0)], .24), -14),
    'press': (lambda: mix(.16, [(0, tick('D5'), 1, 0)], .04, .4), -24),
    'main': (lambda: mix(.7, [(0, strings('D4 A4', .22, .7), 1, 0), (0, wood(1.1), .16, 0)], .08, .7), -18),
    'switch': (lambda: mix(.2, [(0, tick('A4', .07), .8, 0), (.05, tick('D5', .08), 1, 0)], .04, .4), -25),
    'dull': (lambda: mix(.16, [(0, hit(.12, 170, 140, 40, 34), .8, 0)]), -25),
    'hover': (lambda: tick('A5', .05, 110, .04), -38),
    **{f'voice-{w}-{i}': ((lambda w=w, i=i: blip(w, i)), {'agy': -27, 'claude': -26, 'codex': -24, 'court': -22, 'runner': -31}[w]) for w in VOICES for i in range(3)},
}
