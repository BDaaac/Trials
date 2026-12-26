import type { CSSProperties } from 'react';
import { PROVIDERS, type ProviderId } from '../../core/events.ts';
import type { Pose } from '../../shared/view.ts';
import { Backdrop, Button, ChevronsIcon, Display, Hero, isReady, Kin, LinkIcon, NamePlate, ProviderMark, RefreshIcon, Screen, Splat } from '../kit/index.ts';
import { act, isCaseRoute, useApp } from '../store.ts';
import './Cast.css';

const PANEL: Record<ProviderId, { pose: Pose; duty: string }> = {
  claude: { pose: 'object', duty: 'Ищет ошибки и предъявляет обвинения' },
  codex: { pose: 'speak', duty: 'Ищет, чем обвинение опровергнуть' },
  agy: { pose: 'speak', duty: 'Разбирает спор и сверяет с кодом' },
};

export default function Cast() {
  const { providers, settings, back } = useApp();
  const ready = providers?.filter(isReady).length;
  const from = back.at(-1);
  const toCase = !!from && isCaseRoute(from);
  const next = () => {
    if (!settings.castSeen) void act.saveSettings({ ...settings, castSeen: true });
    if (toCase) act.goBack();
    else act.go('new');
  };
  return (
    <Screen label="Состав суда" className="cast" backdrop={<Backdrop seed={23} focus={[836, 330]} splats={5} shards={4} />}>
      <ul className="cast__row">
        {PROVIDERS.map((id, i) => {
          const info = providers?.find((p) => p.id === id);
          const off = !!info && !isReady(info);
          return (
            <li key={id} className={`cast__panel cast__panel--${id} ${off ? 'cast__panel--off' : ''}`} style={{ '--i': i } as CSSProperties}>
              <span className="cast__rays" aria-hidden="true" />
              <Splat seed={31 + i} color="var(--spatter)" className="cast__splat" />
              <Hero who={id} pose={off ? 'concede' : PANEL[id].pose} className="cast__hero" />
              <div className="cast__card">
                <NamePlate who={id} variant="tiers" />
                <div className="cast__info">
                  <p className="cast__duty">{PANEL[id].duty}</p>
                  <p className="cast__state"><ProviderMark info={info} />{info?.version && !off && <small>{info.version}</small>}
                    {off && <Button size="sm" tone="yellow" icon={<LinkIcon />} onClick={() => act.go('providers')}>Подключить</Button>}
                  </p>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <i className="cast__cut cast__cut--1" aria-hidden="true" /><i className="cast__cut cast__cut--2" aria-hidden="true" />

      <div className="cast__head">
        <Display as="h1" size="xl" tilt={5}>Состав суда</Display>
        <i className="cast__bolt" aria-hidden="true" />
      </div>
      <div className="cast__foot">
        <p className="cast__count" role="status">
          <span className="cast__dots" aria-hidden="true">
            {PROVIDERS.map((id) => <i key={id} className={!providers ? 'is-wait' : providers.some((p) => p.id === id && isReady(p)) ? 'is-on' : 'is-off'} />)}
          </span>
          {providers ? <>Подключено <b>{ready}/3</b></> : 'Проверяю программы'}
        </p>
        <Button tone="ink" icon={<RefreshIcon />} busy={!providers} onClick={() => void act.refreshProviders()}>Проверить снова</Button>
        <Button tone="pink" size="lg" className="cast__go" onClick={next}><span className="cast__goin"><Kin>{toCase ? 'Вернуться к делу' : 'К расследованию'}</Kin><ChevronsIcon /></span></Button>
      </div>
    </Screen>
  );
}
