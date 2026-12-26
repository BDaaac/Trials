# Проверка звука измерением: python tools/audio/check.py
# Громкость и пик (ffmpeg ebur128), место повтора, постоянная составляющая, края коротких звуков.
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from build import BANK, OUT, LOUD, PAD
from synth import SR

bank = json.loads(BANK.read_text(encoding='utf-8'))
bad = []


def decode(name):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(OUT / f'{name}.ogg'), '-f', 'f32le', '-ar', str(SR), '-ac', '2', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, '<f4').reshape(-1, 2).T


def meter(x):
    """ffmpeg: интегральная громкость, диапазон, истинный пик."""
    r = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-f', 'f32le', '-ar', str(SR), '-ac', '2', '-i', '-', '-af', 'ebur128=peak=true', '-f', 'null', '-'],
                       input=x.T.astype('<f4').tobytes(), capture_output=True).stderr.decode('utf-8', 'replace').split('Summary:')[-1]
    g = lambda k: float(re.search(k + r':\s+(-?[\d.]+|-inf)', r).group(1))
    return g('I'), g('LRA'), g('Peak')


def expect(ok, what):
    if not ok:
        bad.append(what)
    return '' if ok else '  <-- ' + what


print(f"{'запись':8}{'длина':>7}{'LUFS':>7}{'LRA':>6}{'пик':>7}{'кБ':>6}  повтор: скачок / в самой музыке, расхождение   самая тихая 5-секундка")
for name, (start, end, bar) in bank['tracks'].items():
    x = decode(name)
    s, e, p = int(start * SR), int(end * SR), int(PAD * SR)
    L, R, P = meter(x[:, :e])
    # После конца повтора файл продолжается тем же, что стоит в его начале: иначе на стыке щелчок
    jump, usual = np.abs(x[:, s] - x[:, e - 1]).max(), np.abs(x[:, s] - x[:, s - 1]).max()
    tail, head = x[:, e:e + p // 2], x[:, s:s + p // 2]
    drift = 10 * np.log10(((tail - head) ** 2).sum() / max(1e-9, (head ** 2).sum()))
    dc = np.abs(x.mean(axis=1)).max()
    n = 5 * SR
    quiet = min(10 * np.log10((x[:, i:i + n] ** 2).mean() + 1e-12) for i in range(0, e - n, n))
    note = expect(x.shape[1] >= e + p // 2, f'{name}: файл короче повтора') + expect(P <= -1, f'{name}: пик {P}') + expect(abs(L - LOUD[name]) < 1, f'{name}: громкость {L}') \
        + expect(jump <= usual + .02, f'{name}: щелчок на стыке') + expect(drift < -8, f'{name}: стык не сходится {drift:.1f}') + expect(dc < 1e-3, f'{name}: DC {dc:.4f}') \
        + expect(quiet > -50, f'{name}: тишина внутри записи')
    print(f'{name:8}{end:7.1f}{L:7.1f}{R:6.1f}{P:7.1f}{(OUT / f"{name}.ogg").stat().st_size // 1024:6d}  {jump:.4f} / {usual:.4f}, {drift:.1f} дБ   {quiet:.0f} дБ{note}')

print('\nзвуки')
f = decode('fx')
for name, (at, dur, gain) in bank['fx'].items():
    y = f[:, int(at * SR):int((at + dur) * SR)] * gain
    p = 20 * np.log10(np.abs(y).max() + 1e-9)
    edge = max(np.abs(y[:, :3]).max(), np.abs(y[:, -3:]).max()) / np.abs(y).max()
    note = expect(p < -1, f'{name}: пик {p:.1f}') + expect(edge < .05, f'{name}: резкий край {edge:.3f}') + expect(np.abs(y.mean(axis=1)).max() < .01, f'{name}: DC')
    print(f'{name:16}{dur:6.2f} с  пик {p:6.1f} дБ{note}')
print('\nзамечаний нет' if not bad else '\nзамечания:\n' + '\n'.join(bad))
sys.exit(bool(bad))
