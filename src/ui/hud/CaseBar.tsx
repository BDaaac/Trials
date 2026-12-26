import { useEffect, useRef, useState } from 'react';
import { CAST, failureLabel, type CaseView } from '../../shared/view.ts';
import { api } from '../api.ts';
import { Button, Dialog, GavelIcon, Paper, StopIcon, WarnIcon } from '../kit/index.ts';
import { act } from '../store.ts';
import type { Moment } from './moment.ts';
import './CaseBar.css';

/** Останавливает проверку, а не показ. Поэтому отдельная кнопка и отдельный вопрос. */
export function StopCase({ id, tone }: { id: string; tone: 'pink' | 'ink' }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const stop = async () => {
    setBusy(true);
    await act.run(() => api.stopCase(id));
    setBusy(false);
    setAsk(false);
  };
  return (
    <>
      <Button tone={tone} icon={<StopIcon />} className="casebar__stop" onClick={() => setAsk(true)}>Остановить проверку</Button>
      <Dialog open={ask} title="Остановить проверку?" confirm="Остановить" cancel="Продолжить проверку" busy={busy} onConfirm={() => void stop()} onCancel={() => setAsk(false)}>
        Участники прекратят работу. Журнал и найденные улики останутся в архиве. Чтобы остановить только показ, нажмите «Пауза показа».
      </Dialog>
    </>
  );
}

/** Правый верхний угол: пока дело идёт, остановка, потом вердикт. На последней реплике он зовёт сильнее. */
export function CaseAction({ m, id, stop = 'pink' }: { m: Moment; id: string; stop?: 'pink' | 'ink' }) {
  if (m.open) return <StopCase id={id} tone={stop} />;
  if (m.status !== 'done') return null;
  return <Button tone={m.atEnd ? 'pink' : 'ink'} size={m.atEnd ? 'lg' : 'md'} icon={<GavelIcon />} onClick={() => act.go('verdict')}>К вердикту</Button>;
}

const whoStopped = (v: CaseView): string =>
  v.pausedBy.map((id) => `${CAST[id].name}: ${failureLabel(v.providers[id].problem?.kind ?? '')}`).join('. ');

/** Дело стоит и ждёт человека. Причина словами и путь к решению. */
export function Notice({ m }: { m: Moment }) {
  if (m.status === 'done' || m.status === 'running' || (m.status !== 'paused' && !m.atEnd)) return null;
  const paused = m.status === 'paused';
  return (
    <Paper torn className="notice">
      <WarnIcon className="notice__icon" />
      <div role="status">
        <b>{paused ? 'Заседание ждёт вашего решения' : m.status === 'stopped' ? 'Проверка остановлена' : 'Проверка прервана'}</b>
        <p>{paused ? whoStopped(m.now) || 'Участник недоступен' : 'Найденное сохранено. Проверку можно продолжить.'}</p>
      </div>
      <Button tone="pink" onClick={() => act.go('recovery')}>{paused ? 'Решить' : 'Что дальше'}</Button>
    </Paper>
  );
}

/** Участник выбыл прямо во время эфира: показ сам переходит к экрану 12, один раз. */
export function useRecovery(m: Moment, following: boolean): void {
  const was = useRef(m.shown.status);
  useEffect(() => {
    if (was.current === 'running' && m.shown.status === 'paused' && m.status === 'paused' && following) act.go('recovery');
    was.current = m.shown.status;
  }, [m.shown.status, m.status, following]);
}
