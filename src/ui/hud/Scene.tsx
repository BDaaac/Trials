import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Flat } from '../scene/Flat.tsx';
import Stage from '../scene/Stage.tsx';
import type { StageProps } from '../scene/types.ts';
import { stageNode, useWantedStage } from './stage.ts';

type Live = { stats: { frames: number } } | null;

/** Сцена собирает шейдеры несколько секунд. До первого кадра вместо чёрного экрана стоит плоский вариант того же плана. */
function Scene(props: StageProps) {
  const scene = useRef<Live>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    const t = setInterval(() => { if (scene.current?.stats.frames) setReady(true); }, 60);
    return () => clearInterval(t);
  }, [ready]);
  return (
    <>
      <Stage {...props} onScene={(s) => { scene.current = s; }} />
      {!ready && <div className="scene-flat"><Flat cue={props.cue} /></div>}
    </>
  );
}

export default function HallStage() {
  const props = useWantedStage();
  return props && createPortal(<Scene {...props} />, stageNode);
}
