import { useState, type ReactNode } from 'react';
import { Backdrop, Button, Empty, Screen, useEscape, useHotkeys, useReducedMotion } from '../kit/index.ts';
import { ArtBack } from '../art/ArtBack.tsx';
import { sceneArt } from '../art/pick.ts';
import { useAhead } from '../art/SceneCut.tsx';
import { cueFor } from '../scene/director.ts';
import { act, player, useApp } from '../store.ts';
import { Deck } from './Deck.tsx';
import { toggleShow, useCatchUp, useHoldPlace, type Moment } from './moment.ts';
import { Protocol } from './Protocol.tsx';
import { useStageSlot } from './stage.ts';
import { usePeak } from './usePeak.ts';
import { onBeat, useBeats } from './useRuling.ts';
import './Hud.css';

/** Дела нет: в зал можно попасть только с открытым делом. */
export const NoCase = ({ label }: { label: string }) => (
  <Screen label={label} backdrop={<ArtBack path={sceneArt('', 'raven-throne')} fallback={<Backdrop tone="ink" seed={8} />} />}>
    <Empty dark title="Зал пуст" action={<Button tone="yellow" onClick={() => act.go('archive')}>Открыть архив</Button>}>Откройте дело, и заседание начнётся здесь.</Empty>
  </Screen>
);

/**
 * Общий каркас экранов 07 и 08: сцена во весь кадр, пульт, протокол, клавиши.
 * over лежит между сценой и надписями, children над сценой, actions в пульте справа. peak: номер события, чей рисунок сейчас во весь экран.
 */
export function Hud({ label, plan, m, peak = null, onSpace = toggleShow, over, actions, children }: {
  label: string; plan: 'arena' | 'court'; m: Moment; peak?: number | null; onSpace?: () => void; over?: ReactNode; actions?: ReactNode; children: ReactNode;
}) {
  const { settings, hostHidden, file, textOff } = useApp();
  const reduced = useReducedMotion();
  const [protocol, setProtocol] = useState(false);
  useHoldPlace(file?.summary.id);
  useCatchUp(m.status === 'running');
  // Табличка с текстом есть только в зале
  const bare = plan === 'court' && textOff;
  useEscape(bare, () => act.showText(true));
  useHotkeys({ ...(plan === 'court' && { KeyH: () => act.showText(textOff) }), Space: onSpace, ArrowLeft: () => player.prev(), ArrowRight: () => player.next() });
  // Рядом с открытым протоколом рисунок не во весь экран: убирать нечего
  usePeak(protocol ? null : peak);
  const soon = useAhead();
  const cue = { ...cueFor(m.shown, m.line, plan), soon };
  useBeats(cue.key);
  const stage = useStageSlot({ cue, reducedMotion: reduced, soft: settings.softFlash, paused: hostHidden, onBeat });
  return (
    <Screen label={label} className={`hud hud--${plan} ${protocol ? 'has-protocol' : ''} ${bare ? 'is-bare' : ''}`}>
      <div className="hud__stage" ref={stage} />
      {over}
      <div className="hud__field">
        <div className="hud__main">{children}</div>
        <Protocol m={m} open={protocol} onClose={() => setProtocol(false)} />
      </div>
      <Deck m={m} protocol={protocol} onProtocol={() => setProtocol(!protocol)} text={plan === 'court' ? !textOff : undefined}>{actions}</Deck>
    </Screen>
  );
}
