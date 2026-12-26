import { useState, type CSSProperties, type ReactNode } from 'react';
import { PROVIDERS } from '../../core/events.ts';
import type { Settings as Values } from '../../shared/api.ts';
import { CAST } from '../../shared/view.ts';
import {
  Backdrop, Brush, Button, Cell, Display, EyeIcon, FlashIcon, Folder, Hero, Kin, LinkIcon, NamePlate, PlayIcon, Portrait, ProviderMark, Quotas, Radio, Range, RunIcon, Screen,
  SoundIcon, SpeechIcon, Tabs, TextSizeIcon, Toggle, WindowIcon,
} from '../kit/index.ts';
import { act, useApp } from '../store.ts';
import './Settings.css';

type Tab = 'interface' | 'show' | 'cast';
type Patch = Partial<Values>;
/** Неприменённые правки переживают уход на другой экран. */
let draft: Patch = {};

const percent = (n: number) => `${Math.round(n * 100)} %`;
const MusicIcon = () => <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M9 18V5l11-2.500v13" /><path d="M9 9l11-2.500" /><circle cx="6" cy="18" r="3" fill="currentColor" /><circle cx="17" cy="15.500" r="3" fill="currentColor" /></svg>;

function Row({ icon, title, hint, children }: { icon: ReactNode; title: string; hint?: string; children: ReactNode }) {
  return (
    <Cell className="set__row">
      <span className="set__icon" aria-hidden="true">{icon}</span>
      <i className="set__slash" aria-hidden="true" />
      <div className="set__name"><h2><Kin>{title}</Kin></h2>{hint && <p>{hint}</p>}</div>
      <div className="set__ctl">{children}</div>
    </Cell>
  );
}

/** Проба: выбранные масштаб, движение и вспышки видны здесь до применения. */
function Preview({ v }: { v: Values }) {
  const [turn, setTurn] = useState(0);
  const still = v.motion === 'reduced' || (v.motion === 'system' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  return (
    <section className={`set__try ${still ? '' : 'set__try--move'} ${v.softFlash ? 'set__try--soft' : ''}`} style={{ '--try': v.textScale } as CSSProperties} aria-label="Проба настроек">
      <div className="set__stage" key={`${turn}${v.motion}${v.softFlash}`}>
        <i className="set__rays" aria-hidden="true" />
        <Hero who="claude" pose="object" className="set__face" />
        <div className="set__line"><NamePlate who="claude" variant="line" /><p>Так будут выглядеть реплики на заседании.</p></div>
      </div>
      <Button size="sm" tone="ink" icon={<PlayIcon />} className="set__again" onClick={() => setTurn((n) => n + 1)}>Проба</Button>
    </section>
  );
}

function Cast() {
  const { providers } = useApp();
  return (
    <>
      {PROVIDERS.map((id) => {
        const info = providers?.find((p) => p.id === id);
        return (
          <Cell key={id} className="set__row set__row--cast">
            <Portrait who={id} pose="idle" className="set__who" />
            <i className="set__slash" aria-hidden="true" />
            <div className="set__name"><h2><Kin>{CAST[id].name}</Kin></h2><p>{CAST[id].cli} {info?.version}</p></div>
            <div className="set__limits"><ProviderMark info={info} />{info && <Quotas info={info} />}</div>
          </Cell>
        );
      })}
      <div className="set__more">
        <p>Вход и лимиты принадлежат вашим аккаунтам. Приложение не видит паролей.</p>
        <Button tone="ink" icon={<LinkIcon />} onClick={() => act.go('providers')}>Подключения</Button>
      </div>
    </>
  );
}

export default function Settings() {
  const { settings } = useApp();
  const [tab, setTab] = useState<Tab>('interface');
  const [patch, setPatch] = useState(draft);
  const v: Values = { ...settings, ...patch };
  const dirty = (Object.keys(patch) as (keyof Values)[]).some((k) => patch[k] !== settings[k]);
  const change = (p: Patch) => { draft = { ...patch, ...p }; setPatch(draft); };
  const drop = () => { draft = {}; setPatch(draft); };
  const cancel = () => {
    drop();
    document.querySelector<HTMLElement>('[data-tab][aria-selected="true"]')?.focus();
  };
  const apply = () => {
    void act.saveSettings(v).then((ok) => ok && act.toast('Настройки применены'));
    drop();
  };
  return (
    <Screen label="Настройки" className="set" backdrop={<Backdrop seed={71} focus={[330, 330]} dark="right" splats={6} />}>
      <div className="set__side">
        <Hero who="codex" pose="think" className="set__hero" />
        <Brush seed={17} className="set__brush" />
        <Display as="h1" size="xl" slab="yellow" under tilt={6} className="set__title">Настройки</Display>
      </div>
      <Folder className="set__folder" scroll splat={21} footer={
        <div className="set__foot">
          {dirty && <Button tone="paper" onClick={cancel}>Отменить</Button>}
          <Button tone="pink" size="xl" slashes className="set__apply" why={dirty ? null : 'Изменений нет'} onClick={apply}>Применить</Button>
        </div>
      }>
        <Tabs id="set" label="Разделы настроек" value={tab} onChange={setTab} options={[{ value: 'interface', label: 'Интерфейс' }, { value: 'show', label: 'Показ' }, { value: 'cast', label: 'Участники' }]} />
        <div className="set__panel" id="set-panel" role="tabpanel" aria-labelledby={`set-${tab}`}>
          {tab === 'interface' && (
            <>
              <Row icon={<TextSizeIcon />} title="Размер текста">
                <Radio label="Размер текста" value={v.textScale} onChange={(textScale) => change({ textScale })} options={[{ value: 1, label: '100 %' }, { value: 1.25, label: '125 %' }, { value: 1.5, label: '150 %' }]} />
              </Row>
              <Row icon={<RunIcon />} title="Движение">
                <Radio label="Движение" value={v.motion} onChange={(motion) => change({ motion })} options={[{ value: 'system', label: 'Система' }, { value: 'full', label: 'Полное' }, { value: 'reduced', label: 'Снизить' }]} />
              </Row>
              <Row icon={<FlashIcon />} title="Вспышки" hint="Контрастные врезки и лучи">
                <Toggle label="Вспышки: контрастные врезки и лучи" checked={!v.softFlash} onChange={(on) => change({ softFlash: !on })} />
              </Row>
              <Preview v={v} />
            </>
          )}
          {tab === 'show' && (
            <>
              <Row icon={<SpeechIcon />} title="Скорость показа">
                <Radio label="Скорость показа" value={v.playbackRate} onChange={(playbackRate) => change({ playbackRate })} options={[{ value: 1, label: '1x' }, { value: 2, label: '2x' }, { value: 4, label: '4x' }]} />
              </Row>
              <Row icon={<SoundIcon />} title="Звук" hint="Удары, реплики, кнопки">
                <div className="set__level">
                  <Range label="Громкость" value={v.volume} step={0.05} disabled={!v.sound} onChange={(volume) => change({ volume })} format={percent} />
                  <Toggle label="Звук" checked={v.sound} onChange={(sound) => change({ sound })} />
                </div>
              </Row>
              <Row icon={<MusicIcon />} title="Музыка" hint={v.sound ? 'Идёт за ходом дела' : 'Молчит, пока выключен звук'}>
                <div className="set__level">
                  <Range label="Громкость музыки" value={v.musicVolume} step={0.05} disabled={!v.sound || !v.music} onChange={(musicVolume) => change({ musicVolume })} format={percent} />
                  <Toggle label="Музыка" checked={v.music} disabled={!v.sound} onChange={(music) => change({ music })} />
                </div>
              </Row>
              <Row icon={<EyeIcon />} title="Ставки зрителя" hint="Игра для вас, на дело не влияет">
                <Toggle label="Ставки зрителя" checked={v.bets} onChange={(bets) => change({ bets })} />
              </Row>
              <Row icon={<WindowIcon />} title="При закрытии" hint="Если проверка ещё идёт">
                <Radio label="Что делать с идущей проверкой при закрытии окна" value={v.onClose} onChange={(onClose) => change({ onClose })} options={[{ value: 'ask', label: 'Спросить' }, { value: 'background', label: 'В фоне' }, { value: 'stop', label: 'Стоп' }]} />
              </Row>
              {/* Условия ElevenLabs требуют назвать сервис там, где звучит музыка */}
              <p className="set__credit">Музыка создана вместе с ElevenLabs (Eleven Music), часть звуков тоже (elevenlabs.io)</p>
            </>
          )}
          {tab === 'cast' && <Cast />}
        </div>
      </Folder>
    </Screen>
  );
}
