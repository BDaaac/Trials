// Ошибка простыми словами, задание для ИИ-помощника и повторная проверка. Общее для вердикта и сводки.
import { useEffect, useState } from 'react';
import type { CaseFile, RecheckOutcome } from '../../../shared/api.ts';
import type { ClaimView } from '../../../shared/view.ts';
import { api } from '../../api.ts';
import { Button, DocIcon, FlaskIcon, StatusMark, type MarkTone } from '../../kit/index.ts';
import { act, useApp } from '../../store.ts';
import './Plain.css';

export function PlainWords({ claim: c }: { claim: ClaimView }) {
  const rows: [string, string][] = [
    ['Что сломано', c.observed || c.speech || c.title], ['Когда проявится', c.trigger], ['Чем грозит (мнение участника)', c.consequence],
  ];
  return <dl className="pl">{rows.filter(([, text]) => text).map(([k, text]) => <div key={k}><dt>{k}</dt><dd>{text}</dd></div>)}</dl>;
}

export function CopyBrief({ id, claim }: { id: string; claim: ClaimView }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 4000);
    return () => clearTimeout(t);
  }, [done]);
  const copy = async () => {
    if (!(await act.run(() => api.copyBrief(id, claim.id).then(() => true)))) return;
    setDone(true);
    act.toast('Задание скопировано. Вставьте его своему ИИ-помощнику.');
  };
  return <Button tone="ink" size="sm" icon={<DocIcon />} title={claim.title} onClick={() => void copy()}>{done ? 'Скопировано' : 'Скопировать задание для ИИ'}</Button>;
}

/** Программа только сохраняет патч. Применяет его человек или его ИИ. */
export const ApplyHint = () => (
  <p className="pl-hint">Патч применяете вы: <code>git apply "файл.patch"</code> в папке проекта. Программа ваш код не меняет.</p>
);

const RESULT: Record<RecheckOutcome, { word: string; tone: MarkTone }> = {
  fixed: { word: 'Исправлено', tone: 'ok' },
  still: { word: 'Ещё падает', tone: 'bad' },
  stale: { word: 'Опыт больше не подходит', tone: 'warn' },
  unknown: { word: 'Не удалось проверить', tone: 'off' },
};

export const whyNoRecheck = (file: CaseFile): string | null =>
  !file.repo ? 'Это запись: папки проекта у неё нет' : file.summary.status !== 'done' ? 'Сначала дело должно закончиться' : null;

export function RecheckButton({ file, onStart }: { file: CaseFile; onStart?: () => void }) {
  const { rechecking } = useApp();
  const { id } = file.summary;
  const why = whyNoRecheck(file) ?? (rechecking && rechecking !== id ? `Идёт повторная проверка дела ${rechecking}` : null);
  if (rechecking === id) return <Button tone="paper" size="sm" onClick={() => void act.run(() => api.stopCase(id))}>Остановить проверку</Button>;
  return <Button tone="paper" size="sm" icon={<FlaskIcon />} why={why} onClick={() => { onStart?.(); void act.recheck(id); }}>Проверить, исправлено ли</Button>;
}

/** Итог последней повторной проверки. Без claim показывает все улики дела. */
export function RecheckResult({ file, claim, name }: { file: CaseFile; claim?: string; name?: (id: string) => string }) {
  const { rechecking } = useApp();
  const r = file.recheck;
  if (rechecking === file.summary.id) return <p className="pl-re" role="status"><StatusMark tone="wait">Повторяю опыты на свежей копии</StatusMark> <span>Лимиты участников не тратятся.</span></p>;
  const items = r?.items.filter((x) => !claim || x.claim === claim) ?? [];
  if (!r || !items.length) return null;
  return (
    <div className="pl-re" role="status">
      <ul>{items.map((x) => (
        <li key={x.claim}>{name && <b>{name(x.claim)}</b>}<StatusMark tone={RESULT[x.outcome].tone}>{RESULT[x.outcome].word}</StatusMark><span>{x.reason}</span></li>
      ))}</ul>
      <small>
        Проверено {new Date(r.at).toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}
        {r.baseSha && `: ${r.ref === r.baseSha ? '' : `ветка ${r.ref}, `}версия ${r.baseSha.slice(0, 7)}${r.dirty ? ' вместе с несохранёнными правками' : ''}`}.
        {r.elsewhere && ` Сейчас открыта другая ветка, ${r.elsewhere}: её правки не проверялись.`}
      </small>
    </div>
  );
}
