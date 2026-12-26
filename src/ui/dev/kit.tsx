// Живая витрина: http://localhost:5183/dev/kit.html. В сборку приложения не входит.
import { useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '../style/base.css';
import './kit.css';
import patch from '../../../resources/demo/patches/F01.patch?raw';
import source from '../../../resources/demo/snapshot/retry.py?raw';
import * as K from '../kit/index.ts';
import { act } from '../store.ts';

if (import.meta.env.DEV) Object.assign(window, { act });

const STAMPS: K.StampKind[] = ['CONFIRMED', 'FIXED', 'REFUTED', 'INSUFFICIENT_EVIDENCE', 'CONTESTED', 'BLOCKED', 'OPEN'];
const TONES = ['pink', 'ink', 'paper', 'yellow'] as const;

const Block = ({ title, children, paper }: { title: string; children: ReactNode; paper?: boolean }) => (
  <section className={`kit__block ${paper ? 'kit__block--paper tx-paper' : ''}`}><h2 className="kit__h">{title}</h2><div className="kit__row">{children}</div></section>
);

function Kit() {
  const [tab, setTab] = useState<'code' | 'test' | 'log'>('test');
  const [scope, setScope] = useState('project');
  const [on, setOn] = useState(true);
  const [vol, setVol] = useState(0.6);
  const [branch, setBranch] = useState('main');
  const [ask, setAsk] = useState(false);
  const [panel, setPanel] = useState(false);
  const icons = Object.entries(K).filter(([k]) => k.endsWith('Icon')) as unknown as [string, (p: object) => ReactNode][];
  return (
    <div className="kit">
      <K.InkDefs />
      <K.TopBar />
      <K.Backdrop seed={4} dark="right" />
      <div className="kit__scroll">
        <Block title="Display: заголовки">
          <K.Display as="h1" size="xl" slab="yellow" bolt under>Новое дело</K.Display>
          <K.Display slab="yellow" under>Подключения</K.Display>
          <K.Display slab="ink">Состав суда</K.Display>
          <K.Display slab="pink" bolt>Вердикт</K.Display>
          <K.Display size="md" slab="paper">Улика 03</K.Display>
        </Block>
        <Block title="На бумаге" paper>
          <K.Display under>Двойная отправка</K.Display><K.Display size="md">Очень длинный заголовок, который переносится</K.Display><K.Display size="sm">Мелкий</K.Display>
        </Block>
        <Block title="Plate, NamePlate, CasePlate, EvidenceTag, DemoMark">
          {(['claude', 'codex', 'agy'] as const).map((w) => <K.NamePlate key={w} who={w} variant="tiers" />)}
          {(['claude', 'codex', 'agy'] as const).map((w) => <K.NamePlate key={w} who={w} />)}
          {(['claude', 'codex', 'agy'] as const).map((w) => <K.NamePlate key={w} who={w} variant="tag" />)}
          <K.CasePlate id="001" project="DaoTranslate" /><K.Plate tone="yellow" slashes="end">agy запускает тест</K.Plate><K.Plate tone="ink" size="sm">Мелкая</K.Plate>
          <K.EvidenceTag number="03" where="retry.py : 42" onClick={() => act.toast('Улика открыта')} /><K.DemoMark />
        </Block>
        <Block title="Button: обычная, выключена, занята">
          {TONES.map((t) => <K.Button key={t} tone={t} icon={<K.SaveIcon />}>Сохранить</K.Button>)}
          {TONES.map((t) => <K.Button key={t} tone={t} slashes>В зал суда</K.Button>)}
          <K.Button tone="pink" why="Сначала выберите папку">Начать суд</K.Button><K.Button tone="pink" busy icon={<K.Spinner />}>Готовлю снимок</K.Button><K.Button size="sm">Мелкая</K.Button>
          <K.Button tone="ink" size="lg" slashes>Протокол</K.Button><K.Button tone="pink" size="xl" slashes>Начать суд</K.Button>
          <K.IconButton label="Настройки" tone="ink"><K.GearIcon /></K.IconButton><K.IconButton label="Выбрать папку" tone="paper"><K.FolderIcon /></K.IconButton>
        </Block>
        <Block title="Stamp и StatusMark" paper>
          {STAMPS.map((s) => <K.Stamp key={s} kind={s} />)}{STAMPS.map((s) => <K.Stamp key={s} kind={s} size="sm" />)}
          <K.StatusMark tone="ok">Готов</K.StatusMark><K.StatusMark tone="warn">Нужен вход</K.StatusMark><K.StatusMark tone="bad">Не установлен</K.StatusMark><K.StatusMark tone="off">Выбыл</K.StatusMark><K.StatusMark tone="wait">Ждёт</K.StatusMark>
        </Block>
        <Block title="Portrait, Hero, Raven">
          <div style={{ height: 'calc(150 * var(--u))', display: 'flex', gap: 24, marginTop: 40 }}>
            <K.Portrait who="claude" pose="speak" /><K.Portrait who="codex" tone="role" pose="think" pop /><K.Portrait who="agy" tone="role" pop /><K.Portrait who="agy" shape="photo" tone="mono" /><K.Portrait who="codex" shape="box" pose="shock" dim />
          </div>
          <K.Hero who="agy" pose="speak" className="kit__hero" /><K.Hero who="claude" pose="object" className="kit__hero" /><K.Raven className="kit__hero" /><K.RavenMark className="kit__hero" /><K.RavenMark height={60} />
        </Block>
        <div className="kit__two">
          <K.Folder splat={5}>
            <K.Tabs id="kit" label="Материалы" value={tab} onChange={setTab} options={[{ value: 'code', label: 'Код' }, { value: 'test', label: 'Тест' }, { value: 'log', label: 'Журнал' }]} />
            <div className="kit__form" role="tabpanel" id="kit-panel" aria-labelledby={`kit-${tab}`}>
              <K.Field label="Проект" icon={<K.RepoIcon />} defaultValue="DaoTranslate" action={<K.IconButton label="Выбрать папку" tone="paper"><K.FolderIcon /></K.IconButton>} />
              <K.Field label="С ошибкой" placeholder="src/queue" error="Такой папки в проекте нет" />
              <K.Select label="Ветка" icon={<K.BranchIcon />} value={branch} onChange={setBranch} options={['main', 'fix/retry-key', 'feature/очень-длинное-имя-ветки-с-кириллицей'].map((v) => ({ value: v, label: v }))} />
              <K.Legend>Что проверить?</K.Legend>
              <K.Radio label="Область" value={scope} onChange={setScope} options={[{ value: 'changes', label: 'Изменения' }, { value: 'project', label: 'Весь проект' }, { value: 'folder', label: 'Папка' }]} />
              <K.Checkbox checked={on} onChange={setOn} hint="Исходники останутся без изменений">Подготовить патч</K.Checkbox>
              <K.Toggle label="Звук" checked={on} onChange={setOn} /><K.Range label="Громкость" value={vol} onChange={setVol} format={(v) => `${Math.round(v * 100)}%`} />
              <K.Meter label="Файлы" value={7} total={11} /><K.Meter label="Файлы" tone="cyan" value={3} total={11} />
            </div>
          </K.Folder>
          <K.Paper torn><K.Display slab="yellow" bolt under>Сеанс прерван</K.Display><p>Связь потеряна во время теста. Прогресс сохранён.</p><K.Empty title="Улик нет" action={<K.Button tone="yellow" onClick={() => setPanel(true)}>Открыть панель</K.Button>}>Участники ещё изучают материалы.</K.Empty><K.Button tone="pink" onClick={() => setAsk(true)}>Остановить</K.Button> <K.Button onClick={() => act.toast('Связь с Codex потеряна', 'error')}>Ошибка</K.Button></K.Paper>
        </div>
        <Block title="CodeView">
          <div className="kit__code"><K.CodeView code={source} file="retry.py" mark={[7, 7]} /></div>
          <div className="kit__code"><K.CodeView code={patch} file="retry.py" diff size="lg" /></div>
          <div className="kit__code"><K.CodeView file="a.ts" start={40} code={'// повтор\nexport async function send<T>(task: Task): Promise<T> {\n  const key = `${task.id}-1`;\n  return post(task, key) ?? null;\n}'} mark={[42, 43]} /></div>
        </Block>
        <Block title="Значки">{icons.map(([k, I]) => <span key={k} className="kit__icon" title={k}><I /></span>)}<span className="kit__icon"><K.Spinner /></span></Block>
        <Block title="Фоны">{(['blue', 'yellow', 'pink', 'cyan', 'mono', 'ink'] as const).map((t, i) => <div key={t} className="kit__bg"><K.Backdrop tone={t} seed={i + 1} dark={i ? 'none' : 'right'} /></div>)}<div className="kit__bg"><K.Brush seed={3} w={600} h={300} color="#fff" className="kit__brush" /></div></Block>
      </div>
      <K.Dialog open={ask} title="Остановить суд?" confirm="Остановить" cancel="Продолжить проверку" onCancel={() => setAsk(false)} onConfirm={() => setAsk(false)}>Работающие программы завершатся. Записанные улики останутся в деле.</K.Dialog>
      <K.Panel open={panel} title="Протокол" onClose={() => setPanel(false)}><p>Здесь журнал.</p></K.Panel>
      <K.Toast />
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<Kit />);
