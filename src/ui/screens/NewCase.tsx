import { useState } from 'react';
import { PROVIDERS, type ProviderId } from '../../core/events.ts';
import { finderOf, type CaseMode, type CaseRequest, type ProviderInfo, type RepoInfo } from '../../shared/api.ts';
import { languagesOf } from '../../shared/languages.ts';
import { CAST, modelName } from '../../shared/view.ts';
import { api } from '../api.ts';
import {
  Backdrop, BranchIcon, Button, canPrepare, Checkbox, CloseIcon, Display, Field, FolderIcon, Folder, IconButton, Kin, Legend, LinkIcon, LockIcon, Portrait, Radio, Range, RepoIcon,
  sandboxText, Screen, Select, Spinner, StatusMark, Tabs, Toggle, useSandbox, WarnIcon, type SandboxState,
} from '../kit/index.ts';
import { act, getApp, useApp } from '../store.ts';
import { Book } from './newcase/Book.tsx';
import { count, files, findBlock, groupExcluded, isBlocked, patchRequest, size, useCaseList, usePreview, useRepo, withScope, type Preview, type Tab } from './newcase/model.ts';
import './NewCase.css';

type Form = { repo: RepoInfo; request: CaseRequest; change: (p: Partial<CaseRequest>) => void };

/** Суд проверяет сохранённую в Git версию. Если папка от неё ушла, об этом надо сказать до старта. */
function Unsaved({ repo, request, change }: Form) {
  const n = repo.dirty.length;
  if (!n) return null;
  const here = request.ref === (repo.branch ?? repo.head);
  const one = n % 10 === 1 && n % 100 !== 11;
  const what = `В папке есть ${count(n, 'несохранённый файл', 'несохранённых файла', 'несохранённых файлов')}`;
  return (
    <div className="nc__dirty">
      <WarnIcon />
      <p title={repo.dirty.slice(0, 20).join('\n')}>
        <b>{request.includeDirty && here ? `${what}, суд возьмёт и ${one ? 'его' : 'их'}` : `${what}, в проверку ${one ? 'он не войдёт' : 'они не войдут'}`}</b>
        <small>{!here ? 'Выбрана другая ветка: правки есть только у открытой' : request.includeDirty ? 'Участники увидят эти правки, кроме секретов' : 'Суд увидит только то, что сохранено в Git'}</small>
      </p>
      <Toggle label="Взять несохранённые файлы в проверку" checked={request.includeDirty && here} disabled={!here} onChange={(includeDirty) => change({ includeDirty })} on="Взять" off="Не брать" />
    </div>
  );
}

/** Для каких файлов области суд сможет поставить опыт. */
function Languages({ request, preview, box }: { request: CaseRequest; preview: Preview; box: SandboxState }) {
  if (preview.state !== 'ready' || !preview.data.inScope.length) return null;
  const all = languagesOf(preview.data.inScope);
  const can = all.filter((x) => x.language.runtime), cannot = all.filter((x) => !x.language.runtime);
  const names = (list: typeof all) => list.map((x) => `${x.language.name} (${x.files})`).join(', ');
  const limits = can.filter((x) => x.language.limit).map((x) => `${x.language.name}: ${x.language.limit}`).join('. ');
  const lab = box.busy || box.info?.ready || canPrepare(box.info);
  const debate = request.mode === 'full' && request.providers.length > 1;
  return (
    <section className="nc__langs" aria-label="Языки в области">
      {can.length > 0 && <p><StatusMark tone={lab ? 'ok' : 'warn'}>{names(can)}</StatusMark><span>{lab ? 'суд сможет поставить опыт' : 'опыт возможен, но нужна песочница'}</span>{limits && <small>{limits}</small>}</p>}
      {cannot.length > 0 && <p><StatusMark tone="warn">{names(cannot)}</StatusMark><span>{debate ? 'будет спор, но не вердикт' : 'будут находки, но не вердикт'}</span></p>}
      {!all.length && <p><StatusMark tone="warn">Знакомого кода в области нет</StatusMark><span>опыт поставить не получится</span></p>}
    </section>
  );
}

function Area({ repo, request, change, preview, box }: Form & { preview: Preview; box: SandboxState }) {
  const { scope, ref } = request;
  const branches = repo.branches.map((b) => ({ value: b, label: b }));
  if (!repo.branches.includes(ref)) branches.unshift({ value: ref, label: `Снимок ${ref.slice(0, 7)}` });
  return (
    <>
      <Select label="Ветка" hideLabel icon={<BranchIcon />} value={ref} options={branches} onChange={(v) => change({ ref: v, includeDirty: request.includeDirty && v === repo.branch })} />
      <Legend className="nc__legend">Что проверить?</Legend>
      <Radio label="Что проверить" value={scope.kind} onChange={(kind) => change(withScope(request, repo, kind))}
        options={[{ value: 'changes', label: 'Изменения' }, { value: 'project', label: 'Весь проект' }, { value: 'folder', label: 'Папка' }]} />
      {scope.kind === 'changes' && (
        <Select label="Сравнить с веткой" value={scope.against ?? ''} onChange={(against) => change({ scope: { ...scope, against } })}
          options={repo.branches.map((b) => ({ value: b, label: b === ref ? `${b}, только несохранённые правки` : b }))} />
      )}
      {scope.kind === 'folder' && (
        <Field label="Папка внутри проекта" placeholder="src/queue" icon={<FolderIcon />} value={scope.path ?? ''} onChange={(e) => change({ scope: { ...scope, path: e.target.value } })} />
      )}
      <Languages request={request} preview={preview} box={box} />
    </>
  );
}

const MODE_HINT: Record<CaseMode, string> = {
  full: 'Участники ищут ошибки порознь, потом спорят и проверяют опытами.',
  lead: 'Один участник ищет ошибки, остальные проверяют каждую его находку. Расходует меньше лимита, чем полный суд.',
  fast: 'Один участник и программные опыты. Дешевле, но без спора.',
};

function Rules({ request, change, setMode }: Form & { setMode: (m: CaseMode) => void }) {
  const finder = finderOf(request);
  return (
    <>
      <div className="nc__rule">
        <Radio label="Режим" value={request.mode} onChange={setMode} options={[{ value: 'full', label: 'Полный суд' }, { value: 'lead', label: 'Один ищет' }, { value: 'fast', label: 'Быстрый' }]} />
        <p className="nc__hint">{MODE_HINT[request.mode]}</p>
      </div>
      {finder && (
        <div className="nc__rule">
          <Legend>Кто ищет ошибки</Legend>
          <Radio label="Кто ищет ошибки" size="sm" value={finder} onChange={(id) => change({ finder: id })}
            options={PROVIDERS.filter((id) => request.providers.includes(id)).map((id) => ({ value: id, label: CAST[id].cli }))} />
        </div>
      )}
      <div className="nc__rule nc__rule--line">
        <Legend>Обвинений</Legend>
        <Range label="Сколько обвинений разобрать" min={1} max={8} step={1} value={request.maxClaims} onChange={(maxClaims) => change({ maxClaims })} format={(v) => (v === 1 ? '1' : `до ${v}`)} />
      </div>
      <div className="nc__rule">
        <Legend>Если участник выбыл</Legend>
        <Radio label="Если участник выбыл" size="sm" value={request.onUnavailable} onChange={(onUnavailable) => change({ onUnavailable })}
          options={[{ value: 'ask', label: 'Спросить меня' }, { value: 'continue', label: 'Идти без него' }]} />
      </div>
      <Checkbox checked={request.allowDeps} onChange={(allowDeps) => change({ allowDeps })} hint="Один раз, из официальных реестров, внутри Docker. Сами опыты идут без сети.">Можно скачать зависимости проекта</Checkbox>
    </>
  );
}

/** У каждого героя своя модель. Пустой выбор ничего программе не передаёт. */
function Minds({ request, providers }: { request: CaseRequest; providers: ProviderInfo[] | null }) {
  const pick = (id: ProviderId, model: string) => {
    const { [id]: _, ...rest } = request.models ?? {};
    const models = model ? { ...rest, [id]: model } : rest;
    patchRequest({ models });
    void act.saveSettings({ ...getApp().settings, models });
  };
  return (
    <>
      <ul className="nc__minds">
        {PROVIDERS.filter((id) => request.providers.includes(id)).map((id) => {
          const list = providers?.find((p) => p.id === id)?.models ?? [];
          const own = list.find((m) => m.byDefault), chosen = request.models?.[id] ?? '';
          const options = [{ value: '', label: own ? `По умолчанию (${own.name})` : 'По умолчанию' }, ...list.map((m) => ({ value: m.id, label: m.name }))];
          // Выбранная раньше модель могла пропасть из списка. Молча не меняем: решает человек.
          if (chosen && !list.some((m) => m.id === chosen)) options.push({ value: chosen, label: `${modelName(chosen)}${providers ? ', нет в списке' : ''}` });
          return (
            <li key={id}>
              <Portrait who={id} pose="think" tone="role" className="nc__mind" />
              <Select label={`${CAST[id].name}, ${CAST[id].cli}`} value={chosen} options={options} onChange={(m) => pick(id, m)} />
            </li>
          );
        })}
      </ul>
      <p className="nc__hint">Выбор запомнится для следующих дел. Сильная модель быстрее тратит лимит.</p>
    </>
  );
}

function Contents({ request, change, preview }: Form & { preview: Preview & { retry: () => void } }) {
  const [path, setPath] = useState('');
  const add = () => {
    const p = path.trim().replaceAll('\\', '/').replace(/^\.?\/+|\/+$/g, '');
    if (p && !request.privatePaths.includes(p)) change({ privatePaths: [...request.privatePaths, p] });
    setPath('');
  };
  return (
    <>
      <form className="nc__private" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <Field label="Не показывать участникам" placeholder="папка или файл, например data/clients" icon={<LockIcon />} value={path} onChange={(e) => setPath(e.target.value)}
          action={<Button type="submit" tone="ink" size="sm" why={path.trim() ? null : 'Введите путь'}>Скрыть</Button>} />
        {request.privatePaths.length > 0 && (
          <ul className="nc__chips" aria-label="Скрытые пути">
            {request.privatePaths.map((p) => (
              <li key={p}><code title={p}>{p}</code><IconButton label={`Вернуть ${p}`} onClick={() => change({ privatePaths: request.privatePaths.filter((x) => x !== p) })}><CloseIcon /></IconButton></li>
            ))}
          </ul>
        )}
      </form>
      {preview.state === 'busy' && <p className="nc__wait"><Spinner />Собираю снимок</p>}
      {preview.state === 'error' && (
        <div className="nc__error" role="alert"><StatusMark tone="bad">Снимок не собрался</StatusMark><p>{preview.error}</p><Button size="sm" tone="paper" onClick={preview.retry}>Повторить</Button></div>
      )}
      {preview.state === 'ready' && (
        <div className="nc__snap">
          <dl className="nc__sums">
            <div><dt>Проверить</dt><dd><Kin>{String(preview.data.inScope.length)}</Kin></dd></div>
            <div><dt>Всего в снимке</dt><dd><Kin>{String(preview.data.files.length)}</Kin></dd></div>
            <div><dt>Не войдёт</dt><dd><Kin>{String(preview.data.excluded.length)}</Kin></dd></div>
            <div><dt>Объём</dt><dd><Kin>{size(preview.data.bytes)}</Kin></dd></div>
          </dl>
          <details className="nc__list"><summary>Проверить: {files(preview.data.inScope.length)}</summary><ul>{preview.data.inScope.slice(0, 200).map((f) => <li key={f}>{f}</li>)}</ul>
            {preview.data.inScope.length > 200 && <p>и ещё {files(preview.data.inScope.length - 200)}</p>}</details>
          {groupExcluded(preview.data.excluded).map((g) => (
            <details key={g.reason} className="nc__list nc__list--out"><summary>{g.reason}: {files(g.paths.length)}</summary><ul>{g.paths.slice(0, 200).map((f) => <li key={f}>{f}</li>)}</ul>
              {g.paths.length > 200 && <p>и ещё {files(g.paths.length - 200)}</p>}</details>
          ))}
        </div>
      )}
    </>
  );
}

function SandboxLine({ box }: { box: SandboxState }) {
  const tone = box.busy ? 'wait' : box.info?.ready ? 'ok' : 'warn';
  return (
    <p className="nc__box" title={typeof sandboxText(box) === 'string' ? String(sandboxText(box)) : undefined}>
      <StatusMark tone={tone}>{box.busy ? 'Проверяю песочницу' : box.info?.ready ? 'Песочница готова' : box.info?.canPrepare ? 'Песочница: скачайте образы' : 'Без песочницы: опытов не будет'}</StatusMark>
      {!box.busy && !box.info?.ready && <button type="button" className="nc__link" onClick={() => act.go('providers')}>Подробнее</button>}
    </p>
  );
}

export default function NewCase() {
  const { providers } = useApp();
  const { repo, request, busy, error, pick } = useRepo();
  const preview = usePreview(repo, request);
  const { next, running } = useCaseList();
  const box = useSandbox();
  const [tab, setTab] = useState<Tab>('area');
  const [starting, setStarting] = useState(false);
  const change = patchRequest;
  const block = findBlock({ repo, picking: busy, request, preview, providers, running });

  const setMode = (mode: CaseMode) => {
    if (mode === request.mode) return;
    const free = (id: ProviderId) => providers?.some((p) => p.id === id && !isBlocked(p));
    const one = () => [request.providers.find(free) ?? request.providers[0] ?? 'claude'];
    change({ mode, providers: mode === 'fast' ? one() : request.mode === 'fast' ? [...PROVIDERS] : request.providers });
  };
  const start = async () => {
    setStarting(true);
    const id = await act.run(() => api.startCase({ ...request, finder: finderOf(request) ?? undefined }));
    if (id) await act.openCase(id, 'progress', 'end');
    setStarting(false);
  };
  const form = repo && { repo, request, change };
  const excluded = preview.state === 'ready' ? preview.data.excluded.length : 0;

  return (
    <Screen label="Новое дело" className="nc" backdrop={<Backdrop seed={44} focus={[430, 300]} dark="right" splats={7} />}>
      <Book providers={providers} chosen={request.providers} single={request.mode === 'fast'} onChange={(ids) => change({ providers: ids })} />
      <div className="nc__arch"><button type="button" className="nc__archive" onClick={() => act.go('archive')}><FolderIcon /><span><Kin>Архив дел</Kin></span></button></div>
      <Folder className="nc__folder" scroll splat={9} footer={
        <>
          {block && (
            <p className="nc__block" role="status">
              <span>{block.why}</span>
              {block.go && <button type="button" className="nc__link" onClick={() => act.go(block.go!)}><LinkIcon />Подключения</button>}
              {block.tab && repo && block.tab !== tab && <button type="button" className="nc__link" onClick={() => setTab(block.tab!)}>Показать</button>}
            </p>
          )}
          <Button tone="pink" size="xl" slashes wide busy={starting} why={block?.why} onClick={() => void start()}>Начать суд</Button>
        </>
      }>
        <header className="nc__head">
          <Display as="h1" size="xl" slab="yellow" bolt under tilt={4}>Новое дело</Display>
          {next && <p className="nc__no" aria-label={`Номер дела ${next}`}><Kin>{`№ ${next}`}</Kin></p>}
        </header>
        <div className="nc__repo">
          <button type="button" className={`nc__pick ${repo ? '' : 'nc__pick--empty'}`} onClick={() => void pick()} aria-label={repo ? `Проект ${repo.name}, ${repo.root}. Выбрать другую папку` : 'Выбрать папку проекта'}>
            <RepoIcon />
            <span className="nc__name">{busy ? 'Читаю проект' : repo?.name ?? 'Выберите папку проекта'}{repo && !busy && <small title={repo.root}>{repo.root}</small>}</span>
            <span className="nc__open">{busy ? <Spinner /> : <FolderIcon />}</span>
          </button>
          {error && <p className="nc__fail" role="alert">{error}</p>}
        </div>
        {form ? (
          <>
            <Unsaved {...form} />
            <Tabs id="nc" label="Настройка дела" value={tab} onChange={setTab} className="nc__tabs"
              options={[{ value: 'area', label: 'Область' }, { value: 'rules', label: 'Правила' }, { value: 'models', label: 'Модели' }, { value: 'snapshot', label: 'Снимок', badge: preview.state === 'busy' ? <Spinner /> : excluded ? <b className="nc__badge" title={`Не войдёт: ${count(excluded, 'файл', 'файла', 'файлов')}`}>{excluded}</b> : undefined }]} />
            <div className="nc__panel" id="nc-panel" role="tabpanel" aria-labelledby={`nc-${tab}`}>
              {tab === 'area' && <Area {...form} preview={preview} box={box} />}
              {tab === 'rules' && <Rules {...form} setMode={setMode} />}
              {tab === 'models' && <Minds request={request} providers={providers} />}
              {tab === 'snapshot' && <Contents {...form} preview={preview} />}
            </div>
          </>
        ) : (
          <ol className="nc__steps">
            <li><i aria-hidden="true">1</i><p><b>Папка</b>Выберите проект с Git на этом компьютере.</p></li>
            <li><i aria-hidden="true">2</i><p><b>Область</b>Отметьте, что проверять: весь проект, изменения или одну папку.</p></li>
            <li><i aria-hidden="true">3</i><p><b>Копия</b>Суд сделает снимок и будет работать только с ним.</p></li>
          </ol>
        )}
        <div className="nc__status">
          <p className="nc__lock"><LockIcon />Исходники останутся без изменений</p>
          {repo && <SandboxLine box={box} />}
        </div>
      </Folder>
    </Screen>
  );
}
