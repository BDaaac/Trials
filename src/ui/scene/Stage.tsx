// Сцена суда. Чистый three.js внутри одного компонента, снаружи только договор StageProps.
import { useEffect, useRef, useState } from 'react';
import { Flat } from './Flat.tsx';
import { createScene, type Scene } from './loop.ts';
import type { StageProps } from './types.ts';

const cover = { position: 'absolute', inset: 0, width: '100%', height: '100%' } as const;

/** onScene нужен только странице разработки: счётчик кадров и замеры GPU. */
export default function Stage(props: StageProps & { onScene?: (s: Scene | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene | null>(null);
  const latest = useRef(props);
  latest.current = props;
  /** Что уже прозвучало для текущей реплики: пересборка сцены удар не повторяет. */
  const told = useRef({ key: '', beats: '' });
  if (told.current.key !== props.cue.key) told.current = { key: props.cue.key, beats: '' };
  const onBeat = useRef<NonNullable<StageProps['onBeat']>>((beat, key) => {
    if (told.current.key !== key || told.current.beats.includes(beat)) return;
    told.current.beats += beat;
    latest.current.onBeat?.(beat, key);
  }).current;
  const [flat, setFlat] = useState(false);
  /** Растёт после восстановления контекста: сцена собирается заново. */
  const [round, setRound] = useState(0);

  useEffect(() => {
    const host = box.current!;
    // Холст создаётся здесь: StrictMode монтирует дважды, а потерянный контекст повторно не взять.
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    Object.assign(canvas.style, { ...cover, display: 'block' });
    host.prepend(canvas);
    let gone = false;
    const lost = (e: Event) => {
      e.preventDefault();
      if (gone) return;
      scene.current?.dispose();
      scene.current = null;
      setFlat(true);
    };
    const back = () => { if (!gone) setRound((n) => n + 1); };
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', back);
    try {
      scene.current = createScene(host, canvas, { ...latest.current, onBeat }, !!latest.current.onScene);
      setFlat(false);
    } catch (e) {
      console.info('WebGL2 недоступен, показан плоский вариант сцены.', e);
      setFlat(true);
    }
    latest.current.onScene?.(scene.current);
    return () => {
      gone = true;
      scene.current?.dispose();
      scene.current = null;
      canvas.remove();
    };
  }, [round]);

  useEffect(() => scene.current?.set({ cue: props.cue, reducedMotion: props.reducedMotion, soft: props.soft, paused: props.paused, onBeat }),
    [props.cue, props.reducedMotion, props.soft, props.paused, round]);

  // Плоский вариант не движется: приговор звучит сразу.
  useEffect(() => {
    if (!flat || props.paused || props.cue.shot !== 'gavel') return;
    onBeat('strike', props.cue.key);
    onBeat('split', props.cue.key);
  }, [flat, props.cue.key, props.cue.shot, props.paused]);

  return (
    <div ref={box} aria-hidden="true" style={{ ...cover, overflow: 'hidden', background: '#08090d', contain: 'strict' }}>
      {flat && <Flat cue={props.cue} />}
      <div style={{ ...cover, pointerEvents: 'none', background: 'radial-gradient(120% 105% at 50% 44%, transparent 58%, rgba(8, 6, 16, .62) 100%)' }} />
    </div>
  );
}
