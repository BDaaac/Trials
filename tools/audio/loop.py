# Ищет место повтора по тактам: python tools/audio/loop.py файл=темп[:первый такт] …
# Записи начинаются ровно с сильной доли, поэтому такт номер k стоит на секунде k * 240 / темп.
import subprocess
import sys

import numpy as np

SR, HOP, N = 22050, 256, 2048
FPS = SR / HOP


def load(path, sr=SR, ch=1):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-vn', '-ac', str(ch), '-ar', str(sr), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, '<f4').reshape(-1, ch).T.astype(float)


def bands(x):
    """Громкость полос по кадрам, в логарифме."""
    f = np.lib.stride_tricks.sliding_window_view(np.pad(x, N // 2), N)[::HOP] * np.hanning(N)
    p = np.abs(np.fft.rfft(f, axis=1)) ** 2
    edges = np.unique(np.geomspace(2, N // 2, 49).astype(int))
    return np.log10(np.add.reduceat(p, edges[:-1], axis=1) + 1e-6)


def find(path, bpm, first=0, least=32):
    """Пары тактов, вокруг которых музыка похожа больше всего. Длина повтора кратна четырём тактам: так построены фразы."""
    b = bands(load(path)[0])
    z = (b - b.mean(0)) / (b.std(0) + 1e-6)
    bar = 240 / bpm
    at = lambda k: int(round(k * bar * FPS))
    out = []
    for s in range(first + 1, first + 13):
        for n in range(4, 60, 4):
            e = s + n
            if n * bar < least or at(e + 1) > len(z):
                continue
            # такт до стыка сводится, такт после него слышен первым
            a, c = z[at(s - 1):at(s - 1) + at(2)], z[at(e - 1):at(e - 1) + at(2)]
            m = min(len(a), len(c))
            a, c = a[:m], c[:m]
            out.append((round(float((a * c).sum() / np.sqrt((a * a).sum() * (c * c).sum())), 3), s, e, round(n * bar, 1)))
    return sorted(out, reverse=True)


if __name__ == '__main__':
    for arg in sys.argv[1:]:
        path, tempo = arg.split('=')
        bpm, first = (tempo + ':0').split(':')[:2]
        print(path, '(сходство, с какого такта, до какого, секунд)', find(path, float(bpm), int(first))[:7], flush=True)
