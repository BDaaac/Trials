import type { ProviderInfo } from '../../shared/api.ts';
import { StatusMark, type MarkTone } from './Stamp.tsx';
import { isReady } from './TopBar.tsx';
import './Provider.css';

/** Состояние программы одним словом. Подробная причина лежит в ProviderInfo.problem. */
export function providerState(p: ProviderInfo | undefined): { tone: MarkTone; word: string } {
  if (!p) return { tone: 'wait', word: 'Проверяю' };
  if (!p.installed) return { tone: 'bad', word: 'Не установлен' };
  if (p.loggedIn === false) return { tone: 'warn', word: 'Нужен вход' };
  if (!isReady(p)) return { tone: 'warn', word: p.quota.some((q) => q.usedFraction >= 0.995) ? 'Лимит исчерпан' : 'Проверьте' };
  return { tone: 'ok', word: 'Готов' };
}

export function ProviderMark({ info, className }: { info: ProviderInfo | undefined; className?: string }) {
  const s = providerState(info);
  return <StatusMark tone={s.tone} className={className}>{s.word}</StatusMark>;
}

/** У каждой программы свои названия окон лимита. */
const windowName = (w: string) => (/five|5h|hour/i.test(w) ? '5 часов' : /seven|week|day/i.test(w) ? 'Неделя' : w);

function resetText(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? `сброс в ${time}` : `сброс ${d.toLocaleDateString('ru', { day: 'numeric', month: 'short' })}, ${time}`;
}

/** Лимиты программы. Нет данных от клиента: так и пишем, ничего не оцениваем. */
export function Quotas({ info, className = '' }: { info: ProviderInfo; className?: string }) {
  if (!info.quota.length) return <p className={`quota quota--none ${className}`}>{info.installed ? 'Лимиты не сообщает' : 'Лимиты неизвестны'}</p>;
  return (
    <ul className={`quota ${className}`}>
      {info.quota.map((q) => {
        const used = Math.round(Math.min(1, Math.max(0, q.usedFraction)) * 100);
        return (
          <li key={q.window}>
            <b>{windowName(q.window)}</b>
            <span className={`quota__bar ${used >= 80 ? 'quota__bar--hot' : ''}`} aria-hidden="true"><i style={{ width: `${used}%` }} /></span>
            <span className="quota__text">{used} %{q.resetsAt && <small>, {resetText(q.resetsAt)}</small>}</span>
          </li>
        );
      })}
    </ul>
  );
}
