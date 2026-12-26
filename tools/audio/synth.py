# Инструменты для кнопок, голосов и паузы: всё считается из формул. Нужны numpy и scipy.
# Любой случайный выбор берёт зерно из имени, поэтому пересборка даёт тот же звук.
import zlib
from functools import lru_cache

import numpy as np
from scipy.ndimage import maximum_filter1d, uniform_filter1d
from scipy.signal import butter, sosfilt

SR = 48000
NOTES = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def rng(*key):
    return np.random.default_rng(zlib.crc32(repr(key).encode()))


def midi(name):
    """'C#5' -> 73, 'Bb3' -> 58."""
    i, n = 1, NOTES[name[0]]
    while name[i] in '#b':
        n += 1 if name[i] == '#' else -1
        i += 1
    return n + 12 * (int(name[i:]) + 1)


def hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def secs(d):
    return np.arange(int(d * SR)) / SR


def band(x, lo=None, hi=None, order=2):
    if lo and hi:
        s = butter(order, [lo, min(hi, SR * .49)], 'band', fs=SR, output='sos')
    elif lo:
        s = butter(order, lo, 'high', fs=SR, output='sos')
    else:
        s = butter(order, min(hi, SR * .49), 'low', fs=SR, output='sos')
    return sosfilt(s, x, axis=-1)


def fade(x, a=.002, r=.01):
    """Мягкие края: ни одна нота не начинается и не кончается щелчком."""
    x = x.copy()
    n, m = max(1, int(a * SR)), max(1, int(r * SR))
    n, m = min(n, x.shape[-1] // 2), min(m, x.shape[-1] // 2)
    x[..., :n] *= .5 - .5 * np.cos(np.pi * np.arange(n) / n)
    x[..., -m:] *= .5 + .5 * np.cos(np.pi * np.arange(1, m + 1) / m)
    return x


def pan(x, p):
    """Равномощная панорама, p от -1 до 1."""
    a = (p + 1) * np.pi / 4
    return np.stack([x * np.cos(a), x * np.sin(a)])


# ——— Клавишные ———


@lru_cache(None)
def rhodes(m, dur, vel=.6):
    f0 = hz(m)
    t = secs(min(dur + .25, 6.5))
    w = 2 * np.pi * f0 * t
    bright = (.35 + 1.5 * vel) * np.clip(1.25 - (m - 48) / 60, .35, 1.3)
    ix = bright * (.35 + .65 * np.exp(-t * 3.2))
    y = np.sin(w + ix * np.sin(w * 1.0007))
    y += .26 * vel * np.sin(w * 7.01 + .7 * np.sin(w)) * np.exp(-t * 19)
    y += .10 * np.sin(2 * w) * np.exp(-t * 4)
    env = np.exp(-t * (.55 + .5 * 2 ** ((m - 60) / 18)))
    env *= np.where(t < dur, 1, np.exp(-(t - dur) * 16))
    y = np.tanh(y * env * 1.35 * vel) * .62
    return fade(y, .003, .03)


# ——— Щипковые: модель струны с петлёй задержки ———

@lru_cache(None)
def string(m, dur, soft=.5, t60=2.0, pick=.18, seed=0):
    """soft 0..1: глухота. t60: сколько звенит. Считается блоками по периоду."""
    f0 = hz(m)
    n = int((dur + .2) * SR)
    per = SR / f0
    # Петля: фильтр [d/2, 1-d, d/2] и дробная задержка
    d = .06 + .5 * soft
    N = int(per - 1)
    fr = per - 1 - N
    h = np.convolve([d / 2, 1 - d, d / 2], [1 - fr, fr])
    g = 10 ** (-3 / (t60 * f0))
    e = rng('string', m, seed).standard_normal(N + 8)
    e = band(np.concatenate([e, e, e]), None, 1200 + 9500 * (1 - soft) ** 1.4, 1)[N + 8:2 * N + 16]
    c = max(1, int(pick * N))
    e = e - np.roll(e, c)
    e -= e.mean()
    y = np.zeros(n + N + 8)
    y[8 + N:8 + N + len(e)] = e / (np.abs(e).max() + 1e-9)
    off = 8 + N
    i = off + len(e)
    L = N - 1
    while i < len(y):
        j = min(i + L, len(y))
        k = np.arange(i, j)
        y[i:j] = g * sum(h[q] * y[k - N - q] for q in range(4))
        i = j
    y = y[off:]
    y = band(y, 30)
    t = np.arange(len(y)) / SR
    y *= np.where(t < dur, 1, np.exp(-(t - dur) * 30))
    return fade(y, .0006, .03)


def upright(m, dur, vel=.8):
    """Контрабас щипком: струна, дека, палец."""
    y = string(m, dur, .72, 2.4, .24) * 1.0
    y = y + .55 * band(y, 60, 190) + .30 * band(y, 380, 900)
    t = np.arange(len(y)) / SR
    y = y + .5 * np.sin(2 * np.pi * hz(m) * t) * np.exp(-t * 2.4) * np.where(t < dur, 1, np.exp(-(t - dur) * 30))
    n = int(.02 * SR)
    y[:n] += band(rng('finger', m).standard_normal(n), 700, 2600) * np.exp(-np.arange(n) / SR * 260) * .16
    return fade(np.tanh(y * 1.15 * vel) * .8, .0015, .03)


def pizz(m, dur=.4, vel=.7):
    """Струнная группа щипком: три пульта чуть вразнобой."""
    n = int((dur + .35) * SR)
    out = np.zeros((2, n))
    for i, (cents, late, side) in enumerate([(-6, 0, -.5), (4, .007, .1), (8, .013, .55)]):
        y = string(m, dur, .55 - .12 * vel, .55, .3, i + 1)
        y = y + .8 * band(y, 260, 620) + .3 * band(y, 1100, 2100)
        q = np.arange(0, len(y) - 1, 2 ** (cents / 1200))
        y = np.interp(q, np.arange(len(y)), y)
        s = int(late * SR)
        k = min(len(y), n - s)
        out[:, s:s + k] += pan(y[:k], side)
    return fade(out * vel * .5, .001, .03)


# ——— Ударные ———

def hit(d, f1, f2, bend, decay):
    t = secs(d)
    ph = 2 * np.pi * np.cumsum(f2 + (f1 - f2) * np.exp(-t * bend)) / SR
    return np.sin(ph) * np.exp(-t * decay)


def noise(d, lo, hi, decay, *key):
    t = secs(d)
    return band(rng('noise', d, lo, hi, *key).standard_normal(len(t)), lo, hi) * np.exp(-t * decay)


def stack(*xs):
    out = np.zeros(max(x.shape[-1] for x in xs))
    for x in xs:
        out[:len(x)] += x
    return out


# ——— Пространство и сведение ———

@lru_cache(None)
def room(t60=1.6, dark=4200, pre=.014, name='hall'):
    """Отклик зала: ранние отражения и затухающий шум, верх гаснет быстрее."""
    n = int((t60 * 1.25 + pre) * SR)
    t = np.arange(n) / SR
    g = rng('room', name)
    out = np.zeros((2, n))
    for c in range(2):
        w = g.standard_normal(n)
        lo, mid, hi = band(w, 90, 500), band(w, 500, 2200), band(w, 2200, dark * 2)
        out[c] = .8 * lo * 10 ** (-3 * t / t60) + mid * 10 ** (-3 * t / (t60 * .85)) + .7 * hi * 10 ** (-3 * t / (t60 * .45))
        out[c] *= np.minimum(1, t / .02)
        for _ in range(9):
            out[c][int(g.uniform(.004, .06) * SR)] += g.uniform(-1, 1) * 9
    out = np.roll(out, int(pre * SR), axis=1)
    out[:, :int(pre * SR)] = 0
    out = fade(out, .0001, .05)
    return out / np.sqrt((out ** 2).sum(axis=1).mean())


def limit(x, top=-2.0, look_ms=4):
    """Прозрачный ограничитель пиков с упреждением."""
    c = 10 ** (top / 20)
    w = int(look_ms / 1000 * SR) * 2 + 1
    p = np.abs(x).max(axis=0)
    g = np.minimum(1, c / np.maximum(maximum_filter1d(p, w, mode='wrap'), 1e-9))
    return x * uniform_filter1d(g, w, mode='wrap')


def lufs(x):
    """Интегральная громкость по BS.1770. Нужна, чтобы свести слои; итог сверяется с ffmpeg."""
    y = np.atleast_2d(x)
    s1 = np.array([[1.53512485958697, -2.69169618940638, 1.19839281085285, 1, -1.69065929318241, .73248077421585]])
    s2 = np.array([[1, -2, 1, 1, -1.99004745483398, .99007225036621]])
    y = sosfilt(s2, sosfilt(s1, y, axis=-1), axis=-1)
    b, h = int(.4 * SR), int(.1 * SR)
    if y.shape[1] < b:
        y = np.pad(y, ((0, 0), (0, b - y.shape[1])))
    c = np.cumsum(np.pad((y ** 2).sum(axis=0), (1, 0)))
    z = (c[b::h] - c[:-b:h][:len(c[b::h])]) / b
    if y.shape[0] == 1:
        z = z * 2  # моно играет в оба канала
    L = -.691 + 10 * np.log10(z + 1e-12)
    z = z[L > -70]
    if not len(z):
        return -99.0
    r = -.691 + 10 * np.log10(z.mean()) - 10
    z = z[-.691 + 10 * np.log10(z + 1e-12) > r]
    return float(-.691 + 10 * np.log10(z.mean()))


