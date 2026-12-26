import { useMemo, useState, type ReactNode } from 'react';
import { PROVIDERS, type ProviderId } from '../../core/events.ts';
import type { ProviderInfo } from '../../shared/api.ts';
import { CAST, failureLabel, type CaseView } from '../../shared/view.ts';
import { api } from '../api.ts';
import { hallArt, sceneArt } from '../art/pick.ts';
import { artUrl } from '../art/shelf.ts';
import {
  Brush, Button, Cell, CheckIcon, ChevronDownIcon, Clip, Dialog, Display, DocIcon, Hero, Paper, PlayIcon, Portrait, RefreshIcon, Screen, Splat, TimerIcon, WarnIcon,
} from '../kit/index.ts';
import { act, useApp, useCaseNow } from '../store.ts';
import { NoCase, resumeCase, useBusy } from './work/control.tsx';
import { attemptsOf, clock, plural, quotaResetOf, resetOf, stageLabel } from './work/facts.ts';
import { PropHero } from './work/PropHero.tsx';
import './Recovery.css';

const GONE = ['failed', 'waived', 'absent'];
const list = (ids: readonly ProviderId[]) => ids.map((id) => CAST[id].name).join(' и ');

/** Причина одной фразой: что случилось с программой. */
const CAUSE: Record<string, string> = {
  AUTH_REQUIRED: 'Программа просит войти в аккаунт.',
  RATE_LIMITED: 'Лимит подписки исчерпан.',
  NO_COVERAGE: 'Ответ пришёл, но код программа не открывала. Такой ответ не принимаем.',
  NO_RESULT: 'Соединение оборвалось, ответа нет.',
  INVALID_OUTPUT: 'Ответ пришёл не по форме, прочитать его нельзя.',
  FORBIDDEN_TOOL: 'Программа попыталась выйти за пределы снимка. Запрос прерван.',
  TIMEOUT: 'Программа не ответила за отведённое время.',
  INTERRUPTED: 'Приложение закрылось раньше, чем пришёл ответ.',
  NOT_INSTALLED: 'Программа не найдена на этом компьютере.',
};
const causeOf = (kind: string) => CAUSE[kind] ?? `Запрос не удался: ${failureLabel(kind)}.`;

function resetText(iso: string): string {
  const d = new Date(iso), time = d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? `сегодня в ${time}` : `${d.toLocaleDateString('ru', { day: 'numeric', month: 'long' })} в ${time}`;
}

const Fact = ({ icon, tone, children }: { icon: ReactNode; tone: 'bad' | 'ok' | 'note'; children: ReactNode }) => (
  <li className={`rc__fact rc__fact--${tone}`}><i aria-hidden="true">{icon}</i><div>{children}</div></li>
);

/** Что уже лежит на диске: считаем по журналу, а не обещаем. */
function savedText(view: CaseView, answers: number): string {
  const runs = view.claims.reduce((n, c) => n + c.runs.filter((r) => !r.running).length, 0) + view.suite.filter((r) => !r.running).length;
  const parts = [
    answers && plural(answers, 'ответ', 'ответа', 'ответов'),
    view.claims.length && plural(view.claims.length, 'обвинение', 'обвинения', 'обвинений'),
    runs && plural(runs, 'прогон тестов', 'прогона тестов', 'прогонов тестов'),
  ].filter(Boolean);
  return parts.length ? `Сохранено: ${parts.join(', ')}.` : 'Снимок проекта сохранён, ответов пока нет.';
}

/** Потеря участника, перерыв или просто зал этого дела. */
function Portico({ art }: { art: string }) {
  return (
    <div className="rc__back" aria-hidden="true">
      <img src={artUrl(art)} alt="" draggable={false} />
      <Brush seed={3} color="var(--sky)" className="rc__brush rc__brush--a" /><Brush seed={8} color="var(--sky)" className="rc__brush rc__brush--b" /><Brush seed={5} color="var(--sky)" className="rc__brush rc__brush--c" />
      <Splat seed={21} density={1.3} color="var(--spatter)" className="rc__drops rc__drops--a" /><Splat seed={26} density={1.3} color="var(--spatter)" className="rc__drops rc__drops--c" />
    </div>
  );
}

const Shout = () => (
  <svg className="rc__shout" viewBox="0 0 150 160" aria-hidden="true">
    <path d="M48 8h62l34 38-8 58-42 20H62l-46 30 14-42L6 66z" fill="#08090d" stroke="#fff" strokeWidth="7" strokeLinejoin="round" />
    <path d="M52 18h54l27 32-7 47-36 17H58l-24 18 8-28-24-40z" fill="var(--yellow)" />
    <path d="m66 28 26-2-10 52-14 1zM64 88l16-1-2 16-16 1z" fill="#08090d" />
  </svg>
);

const Spark = () => <svg className="rc__spark" viewBox="0 0 120 90" aria-hidden="true"><path d="m52 78 6-76 20 6zM36 78 2 34l16-8zM74 80l28-44 14 10z" fill="var(--yellow)" stroke="#08090d" strokeWidth="3" strokeLinejoin="round" /></svg>;

function LoginStep({ who, info, busy, onLogin, onCheck }: { who: ProviderId; info?: ProviderInfo; busy: string | null; onLogin: () => void; onCheck: () => void }) {
  if (info?.loggedIn) return <Fact icon={<CheckIcon />} tone="ok">Вход в {CAST[who].cli} выполнен. Можно повторять запрос.</Fact>;
  return (
    <Fact icon={<PlayIcon />} tone="note">
      Войдите в {CAST[who].cli}, затем проверьте вход.
      <span className="rc__login"><Button tone="yellow" size="sm" busy={busy === 'login'} onClick={onLogin}>Открыть вход</Button><Button tone="paper" size="sm" busy={busy === 'check'} onClick={onCheck}>Проверить вход</Button></span>
    </Fact>
  );
}

export default function Recovery() {
  const { file, providers } = useApp();
  const view = useCaseNow();
  const events = file?.events ?? [];
  const attempts = useMemo(() => attemptsOf(events), [events]);
  const { busy, run } = useBusy();
  const [ask, setAsk] = useState(false);
  if (!file) return <NoCase label="Сеанс прерван" />;

  const { id, status } = file.summary;
  /** По каждому выбывшему нужно отдельное решение. Решённые из очереди уходят. */
  const queue = status === 'paused' ? view.pausedBy.filter((p) => view.providers[p].state === 'failed') : [];
  const who = queue[0];
  const problem = who && view.providers[who].problem;
  const kind = problem?.kind ?? '';
  const info = who && providers?.find((p) => p.id === who);
  const others = PROVIDERS.filter((p) => p !== who && (!GONE.includes(view.providers[p].state) || queue.includes(p)));
  const answers = attempts.filter((a) => a.ok).length;
  const lastTry = who && attempts.findLast((a) => a.who === who);
  const reset = who && kind === 'RATE_LIMITED' ? quotaResetOf(events, who) ?? resetOf(info?.quota ?? []) : null;
  /** Ищущий выбывает до обвинений: поиск перейдёт к первому из оставшихся, говорим об этом заранее. */
  const heir = who && who === view.finder && view.stage === 'investigate' ? others[0] : undefined;
  const broken = status !== 'running' && status !== 'done';

  const decide = (name: string, work: () => Promise<void>) => run(name, async () => {
    const ok = await act.run(async () => { await work(); return true; });
    setAsk(false);
    if (!ok) return;
    if (queue.length > 1) return act.toast(`Решение принято. Осталось решить: ${list(queue.slice(1))}.`);
    if (await resumeCase(id)) act.go('progress', { replace: true });
  });
  const later = () => {
    act.toast(`Дело ${id} отложено. Оно ждёт в архиве.`);
    act.go('title');
  };
  const goOn = () => run('resume', async () => { if (await resumeCase(id)) act.go('progress', { replace: true }); });

  const cast = who ?? PROVIDERS.find((p) => view.providers[p].state === 'working') ?? 'claude';
  const title = !broken ? 'Сбоев нет' : status === 'stopped' ? 'Остановлено' : 'Сеанс прерван';

  return (
    <Screen label={title} className="rcv" backdrop={<Portico art={(who ? sceneArt(id, `lost-seat-${who}`, 'lost-seat') : broken ? sceneArt(id, 'recess') : null) ?? hallArt(id)} />}>
      <div className={`rc__hero rc__hero--${cast}`} aria-hidden="true">
        {cast === 'agy' && broken ? <PropHero file="iris-cable" who="agy" fallback="shock" /> : <Hero who={cast} pose={broken ? (who || status === 'interrupted' ? 'shock' : 'think') : 'idle'} />}
        {broken && <><Shout />{cast === 'agy' && <Spark />}</>}
      </div>

      <Paper torn className="rc__paper">
        <Clip className="rc__clip" /><Splat seed={4} className="rc__splat rc__splat--a" /><Splat seed={11} className="rc__splat rc__splat--b" />
        <Display as="h1" size="xl" slab="yellow" bolt under tilt={4} className="rc__title">{title}</Display>

        <div className="rc__body">
          {who ? (
            <Cell className="rc__who">
              <Portrait who={who} pose="shock" shape="box" tone="role" />
              <p><b>{CAST[who].cli}</b> / {CAST[who].name}</p>
              {queue.length > 1 && <span>1 из {queue.length}, затем {list(queue.slice(1))}</span>}
            </Cell>
          ) : (
            <Cell className="rc__who rc__who--case"><p><b>Дело {id}</b> / {view.project}</p></Cell>
          )}

          <ul className="rc__facts">
            {who && <Fact icon={<WarnIcon />} tone="bad"><b>{causeOf(kind)}</b></Fact>}
            {!who && status === 'paused' && <Fact icon={<CheckIcon />} tone="ok"><b>Все решения приняты.</b> Дело можно продолжить.</Fact>}
            {status === 'interrupted' && <Fact icon={<WarnIcon />} tone="bad"><b>Приложение закрылось во время проверки.</b> Если ответ успел прийти, мы его подхватим. Если нет, спросим, повторять ли запрос.</Fact>}
            {status === 'stopped' && <Fact icon={<WarnIcon />} tone="bad"><b>Вы остановили проверку.</b> Незаконченные запросы отправим заново, это снова расходует лимит.</Fact>}
            {!broken && <Fact icon={<CheckIcon />} tone="ok"><b>{status === 'done' ? 'Дело закрыто, решать нечего.' : 'Проверка идёт, решать нечего.'}</b></Fact>}
            {broken && <Fact icon={<CheckIcon />} tone="ok">{savedText(view, answers)}</Fact>}
            {who && kind === 'RATE_LIMITED' && <Fact icon={<TimerIcon />} tone="note">{reset ? <>Лимит обновится <b>{resetText(reset)}</b>.</> : `Когда обновится лимит, ${CAST[who].cli} не сообщил.`}</Fact>}
            {who && kind === 'AUTH_REQUIRED' && (
              <LoginStep who={who} info={info} busy={busy} onLogin={() => run('login', () => act.run(() => api.login(who)))} onCheck={() => run('check', () => act.refreshProviders())} />
            )}
          </ul>

          {who && (
            <details className="rc__more" onToggle={(e) => e.currentTarget.open && e.currentTarget.scrollIntoView({ block: 'nearest' })}>
              <summary><DocIcon /><span>Подробности</span><ChevronDownIcon className="rc__arrow" /></summary>
              <dl>
                <div><dt>Этап</dt><dd>{stageLabel(view)}</dd></div>
                {lastTry && <div><dt>Запрос</dt><dd>№ {attempts.filter((a) => a.who === who && a.stage === lastTry.stage).length} на этом этапе, шёл {clock((lastTry.end ?? view.tMs) - lastTry.start)}, прочитано файлов: {lastTry.files}</dd></div>}
                <div><dt>Код сбоя</dt><dd className="sel"><code>{kind}</code></dd></div>
                <div><dt>Сообщение</dt><dd className="sel">{problem?.detail || 'Программа ничего не сообщила.'}</dd></div>
              </dl>
            </details>
          )}
        </div>

        <div className="rc__acts">
          {who && <p className="rc__cost">Повтор отправит новый запрос и израсходует лимит {CAST[who].cli}.</p>}
          {who ? (
            <>
              <Button tone="pink" size="lg" slashes icon={<RefreshIcon />} busy={busy === 'retry'} onClick={() => decide('retry', () => api.retryProvider(id, who))}>Повторить</Button>
              <Button tone="ink" size="lg" onClick={later}>Отложить</Button>
              <Button tone="paper" size="md" why={others.length ? null : 'Других участников не осталось: дело не закончить'} onClick={() => setAsk(true)}>{`Продолжить, ${CAST[who].name} выбывает`}</Button>
            </>
          ) : broken ? (
            <>
              <Button tone="pink" size="lg" slashes icon={<PlayIcon />} busy={busy === 'resume'} onClick={goOn}>Продолжить</Button>
              <Button tone="ink" size="lg" onClick={later}>Отложить</Button>
            </>
          ) : <Button tone="pink" size="lg" slashes onClick={() => act.go(status === 'done' ? 'summary' : 'progress')}>{status === 'done' ? 'К сводке' : 'К ходу проверки'}</Button>}
        </div>
      </Paper>

      {who && (
        <Dialog open={ask} title={`${CAST[who].name} выбывает?`} confirm="Продолжить дело" busy={busy === 'waive'} onConfirm={() => decide('waive', () => api.waiveProvider(id, who))} onCancel={() => setAsk(false)}>
          <p>{others.length === 1 ? `Останется один участник: ${list(others)}. Возразить и проверить его работу будет некому, поэтому спорные обвинения могут остаться без решения.` : `Дальше работают ${list(others)}. Новых находок, возражений и опытов от ${CAST[who].cli} не будет.`}{heir && ` Искать ошибки дальше будет ${CAST[heir].name} (${CAST[heir].cli}).`}{view.finder && view.stage === 'relevance' && ' Независимо проверить опыт будет некому, поэтому обвинения останутся недоказанными.'}{queue.length > 1 && ` Затем спросим про следующего: ${list(queue.slice(1))}.`}</p>
          <p>Уже полученные ответы останутся в деле. Вернуть участника в это дело нельзя.</p>
        </Dialog>
      )}
      <span className="vh" role="status">{who ? `${CAST[who].name}: ${failureLabel(kind)}` : title}</span>
    </Screen>
  );
}
