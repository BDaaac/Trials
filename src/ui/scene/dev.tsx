// Страница разработки сцены: http://localhost:5183/scene/dev.html. В сборку приложения не входит.
// window.scene.set({ shot: 'duel', speaker: 'claude' }) меняет мизансцену, window.scene.stats — замеры.
import '@fontsource-variable/sofia-sans-extra-condensed/wght-italic.css';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PROVIDERS, type Actor, type ProviderId } from '../../core/events.ts';
import { actorName, CAST, type Pose } from '../../shared/view.ts';
import type { Scene } from './loop.ts';
import Stage from './Stage.tsx';
import Verdict from './Verdict.tsx';
import type { Shot, StageProps } from './types.ts';

const SHOTS: Shot[] = ['arena', 'speaker', 'duel', 'objection', 'judge', 'gavel', 'title'];
const POSES: Pose[] = ['idle', 'think', 'speak', 'object', 'concede', 'shock'];

interface Setup {
  n: number; shot: Shot; speaker: Actor | null; against: ProviderId | null; poses: Record<ProviderId, Pose>; absent: ProviderId[];
  reducedMotion: boolean; soft: boolean; paused: boolean; panel: boolean; ui: boolean;
}

let live: Scene | null = null;

function Dev() {
  const [s, setS] = useState<Setup>({
    n: 1, shot: 'arena', speaker: null, against: null, poses: { claude: 'idle', codex: 'think', agy: 'idle' }, absent: [],
    reducedMotion: false, soft: false, paused: false, panel: false, ui: false,
  });
  const set = (p: Partial<Setup>) => setS((o) => ({ ...o, ...p, n: o.n + 1 }));
  const [info, setInfo] = useState('');
  /** Ключ реплики, для которой уже въезжают панели: тогда ложится слово приговора. */
  const [word, setWord] = useState('');
  useEffect(() => {
    Object.assign(window, { scene: { set, get stats() { return live?.stats; } } });
    const t = setInterval(() => {
      const x = live?.stats;
      if (x) setInfo(`${x.delta.toFixed(1)} мс между кадрами · GPU ${x.gpu?.toFixed(2) ?? '—'} · CPU ${x.cpu.toFixed(2)} · dpr ${x.dpr.toFixed(2)} · вызовов ${x.calls} · ${x.frames} кадров`);
    }, 300);
    return () => clearInterval(t);
  }, []);
  const props: StageProps = {
    cue: { key: `dev:${s.n}`, shot: s.shot, speaker: s.speaker, against: s.against, poses: s.poses, absent: s.absent },
    reducedMotion: s.reducedMotion, soft: s.soft, paused: s.paused,
  };
  const pick = <T extends string>(label: string, value: T | '', all: readonly T[], on: (v: T) => void, name: (v: T) => string = String) => (
    <label>{label} <select value={value} onChange={(e) => on(e.target.value as T)}>{all.map((v) => <option key={v} value={v}>{name(v)}</option>)}</select></label>
  );
  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <Stage {...props} onScene={(x) => { live = x; }} onBeat={(beat, key) => { ((window as { beats?: unknown[] }).beats ??= []).push([beat, key, performance.now()]); if (beat === 'split') setWord(key); }} />
      {/* Слово ждёт 2,15 с внутри себя: здесь отсчёт сдвинут, чтобы оно легло вслед за панелями. */}
      <style>{'.word-now .ink{animation-delay:.75s!important}'}</style>
      {s.shot === 'gavel' && word === props.cue.key && <div className="word-now"><Verdict key={s.n} word="ДОКАЗАНО" /></div>}
      {s.ui && <>
        <div style={{ position: 'absolute', inset: '0 0 auto', height: '7.2%', background: '#08090d' }} />
        <div style={{ position: 'absolute', left: '4%', right: '4%', top: '79%', height: '11.5%', background: '#08090d', border: '3px solid #f5f0e6', transform: 'skewX(-12deg)' }} />
      </>}
      <button type="button" onClick={() => setS((o) => ({ ...o, panel: !o.panel }))} style={{ position: 'absolute', left: 8, top: 8, opacity: s.panel ? 1 : 0.25 }}>Пульт</button>
      {s.panel && (
        <div style={{ position: 'absolute', left: 8, top: 40, display: 'grid', gap: 6, padding: 12, background: '#08090de0', color: '#f5f0e6', font: '14px sans-serif' }}>
          {pick('План', s.shot, SHOTS, (shot) => set({ shot }))}
          {pick<Actor | 'none'>('Говорит', s.speaker ?? 'none', ['none', ...PROVIDERS, 'court', 'runner'], (v) => set({ speaker: v === 'none' ? null : v }), (v) => (v === 'none' ? 'никто' : actorName(v)))}
          {pick<ProviderId | 'none'>('Против', s.against ?? 'none', ['none', ...PROVIDERS], (v) => set({ against: v === 'none' ? null : v }), (v) => (v === 'none' ? 'никого' : CAST[v].name))}
          {PROVIDERS.map((id) => (
            <div key={id}>
              {pick(CAST[id].name, s.poses[id], POSES, (v) => set({ poses: { ...s.poses, [id]: v } }))}{' '}
              <label><input type="checkbox" checked={s.absent.includes(id)} onChange={(e) => set({ absent: e.target.checked ? [...s.absent, id] : s.absent.filter((x) => x !== id) })} /> нет на месте</label>
            </div>
          ))}
          {(['reducedMotion', 'soft', 'paused', 'ui'] as const).map((k) => (
            <label key={k}><input type="checkbox" checked={s[k]} onChange={(e) => setS((o) => ({ ...o, [k]: e.target.checked }))} /> {{ reducedMotion: 'меньше движения', soft: 'мягкий режим', paused: 'пауза рендера', ui: 'места под интерфейс' }[k]}</label>
          ))}
          <span>{info}</span>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Dev /></StrictMode>);
