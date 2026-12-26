# Собирает музыку и звуки: python tools/audio/build.py [--only имя,имя|fx]
# Музыка: темы ElevenLabs из tools/audio/source/eleven. Итог: assets/audio/*.ogg и src/ui/sound/bank.json (точки повтора и места звуков в общем файле).
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
import fx
from synth import SR, limit, lufs

ROOT = Path(__file__).resolve().parents[2]
SOURCE, OUT, BANK = Path(__file__).parent / 'source', ROOT / 'assets/audio', ROOT / 'src/ui/sound/bank.json'
# Громкость сцены, LUFS. Под чтение реплик музыка тише, чем на титуле
LOUD = {'title': -19, 'archive': -21, 'repair': -21.5, 'close': -20, 'inquiry': -21.5, 'hearing': -21.5, 'dispute': -20, 'trial': -21, 'hush': -23}
# Темы ElevenLabs: темп, с какого такта играть, такты повтора (с какого, до какого), тактов на сведение стыка.
# Записи начинаются с сильной доли, поэтому такт k стоит на секунде k * 240 / темп. Места повтора найдены loop.py.
# Файлы лежат в source/eleven.
TRACKS = {'title': (112, 0, 6, 26, 1), 'close': (96, 0, 2, 22, 1), 'inquiry': (90, 4, 5, 21, 1), 'hearing': (100, 0, 3, 23, 1),
          'dispute': (160, 0, 3, 27, 2), 'trial': (120, 0, 4, 24, 2), 'hush': (70, 0, 2, 14, 2),
          'repair': (96, 0, 3, 23, 1), 'archive': (80, 0, 5, 17, 1)}
# PAD: запас после конца повтора, потому что сжатие портит край файла
PAD = .25


def decode(path, af, *cut):
    raw = subprocess.run(['ffmpeg', '-v', 'error', *cut, '-i', str(path), '-vn', '-af', af, '-ar', str(SR), '-ac', '2', '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, '<f4').reshape(-1, 2).T.astype(float)


def level(x, name):
    for _ in range(3):
        x = limit(x * 10 ** ((LOUD[name] - lufs(x)) / 20), -2.2)
    return x


def track(name):
    bpm, first, start, end, join = TRACKS[name]
    x = decode(SOURCE / f'eleven/{name}.mp3', 'highpass=f=26')
    bar = 240 / bpm
    at = lambda k: int(round(k * bar * SR))
    j, p, s, e = at(join), int(PAD * SR), at(start), at(end)
    # Последние такты повтора сведены с тактами перед его началом: ритм совпадает, поэтому стык не слышен
    r = np.arange(j) / j
    x[:, e - j:e] = x[:, e - j:e] * np.cos(r * np.pi / 2) + x[:, s - j:s] * np.sin(r * np.pi / 2)
    x = np.concatenate([x[:, at(first):e], x[:, s:s + p]], axis=1)
    return level(x, name), [round((s - at(first)) / SR, 5), round((e - at(first)) / SR, 5), round(bar, 5)]


def encode(x, name, rate):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '2', '-i', '-', '-c:a', 'libopus',
                    '-b:a', f'{rate}k', '-vbr', 'on', '-frame_duration', '20', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact',
                    str(OUT / f'{name}.ogg')], input=x.T.astype('<f4').tobytes(), check=True)


def sprite():
    """Все короткие звуки в одном файле: один запрос, одно раскодирование."""
    gap, at, parts, places = np.zeros((2, int(.08 * SR))), 0, [], {}
    for name, (play, top) in fx.FX.items():
        y = play()
        y = y * 10 ** (-3 / 20) / np.abs(y).max()
        parts += [gap, y]
        at += gap.shape[1]
        places[name] = [round(at / SR, 5), round(y.shape[1] / SR, 4), round(10 ** ((top + 3) / 20), 4)]
        at += y.shape[1]
    encode(np.concatenate(parts + [gap, gap], axis=1), 'fx', 104)
    return places


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    only = sys.argv[sys.argv.index('--only') + 1].split(',') if '--only' in sys.argv else [*TRACKS, 'fx']
    bank = json.loads(BANK.read_text(encoding='utf-8'))
    tracks = {}
    for name in TRACKS:
        if name in only:
            x, tracks[name] = track(name)
            encode(x, name, 112)
            print(name, tracks[name], f'{lufs(x):.1f} LUFS', flush=True)
        else:
            tracks[name] = bank['tracks'][name]
    places = sprite() if 'fx' in only else bank['fx']
    BANK.write_text(json.dumps({'tracks': tracks, 'fx': places}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8', newline='\n')
    print('всего', round(sum(f.stat().st_size for f in OUT.glob('*.ogg')) / 1e6, 2), 'МБ')
