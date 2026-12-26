import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { PROVIDERS, type ProviderId } from '../../core/events.ts';
import type { ProviderInfo } from '../../shared/api.ts';
import { CAST, type Pose } from '../../shared/view.ts';
import { api } from '../api.ts';
import {
  Backdrop, BoxIcon, BranchIcon, Button, canPrepare, CheckIcon, Display, DownloadIcon, FlaskIcon, Hero, isReady, Kin, Portrait, ProviderMark, Quotas, RefreshIcon,
  RepoIcon, sandboxText, Screen, SlidersIcon, StatusMark, TerminalIcon, useSandbox,
} from '../kit/index.ts';
import { act, useApp } from '../store.ts';
import './Providers.css';

const ICON: Record<ProviderId, ReactNode> = { claude: <RepoIcon />, codex: <BranchIcon />, agy: <BoxIcon /> };
const POSE: Record<ProviderId, Pose> = { claude: 'object', codex: 'think', agy: 'speak' };

function Row({ id, info, n }: { id: ProviderId; info: ProviderInfo | undefined; n: number }) {
  const [opened, setOpened] = useState(false);
  const off = !!info && !isReady(info);
  const login = async () => {
    const done = await act.run(async () => { await api.login(id); return true; });
    if (done) setOpened(true);
  };
  return (
    <li className={`prov__row ${off ? 'prov__row--hot' : ''}`} style={{ '--n': n } as CSSProperties}>
      <Portrait who={id} pose={off ? 'shock' : POSE[id]} pop className="prov__face" />
      <div className="prov__body">
        <h2 className="prov__name"><Kin>{CAST[id].name}</Kin></h2>
        <i className="prov__sep prov__sep--pink" aria-hidden="true" />
        <p className="prov__cli"><span aria-hidden="true">{ICON[id]}</span><b>{CAST[id].cli}</b><small>{info ? info.version ?? 'нет' : '…'}</small></p>
        <i className="prov__sep" aria-hidden="true" />
        <ProviderMark info={info} className="prov__mark" />
      </div>
      <div className="prov__more">
        {off ? (
          <>
            <p className="prov__why">
              {opened ? 'Войдите в открывшемся окне, затем нажмите «Проверить снова».' : info.problem}
              {!info.installed && ` Установите ${CAST[id].cli} и проверьте снова.`}
            </p>
            {info.installed && info.loggedIn !== true && <Button tone="ink" icon={<TerminalIcon />} onClick={() => void login()} title={`Откроется официальный клиент ${CAST[id].cli}. Приложение не видит пароль.`}>{opened ? 'Открыть ещё раз' : 'Войти в клиенте'}</Button>}
            {info.installed && info.quota.length > 0 && <Quotas info={info} />}
          </>
        ) : info ? (
          <>
            <Quotas info={info} />
            {info.version !== info.verifiedVersion && <p className="prov__ver">Проверено на {info.verifiedVersion}</p>}
          </>
        ) : <p className="prov__wait">Спрашиваю версию, вход и лимиты</p>}
      </div>
    </li>
  );
}

export default function Providers() {
  const { providers, back } = useApp();
  const box = useSandbox();
  const ready = providers?.filter(isReady).length ?? 0;
  const from = back.at(-1);
  const again = () => { void act.refreshProviders(); box.check(); };
  // Вернулись из окна входа: статус обновляется сам, без лишнего нажатия
  useEffect(() => {
    let left = 0;
    const blur = () => { left = Date.now(); };
    const focus = () => { if (left && Date.now() - left > 4000) void act.refreshProviders(); left = 0; };
    addEventListener('blur', blur);
    addEventListener('focus', focus);
    return () => { removeEventListener('blur', blur); removeEventListener('focus', focus); };
  }, []);
  return (
    <Screen label="Подключения" className="prov" backdrop={<Backdrop seed={12} focus={[560, 160]} splats={4} shards={7} dark="bottom" />}>
      <div className="prov__side" aria-hidden="true"><i className="prov__wedge" /><Hero who="agy" pose="object" className="prov__hero" /></div>
      <header className="prov__head">
        <span className="prov__badge" aria-hidden="true"><SlidersIcon /></span>
        <Display as="h1" size="xl" slab="yellow" under tilt={3}>Подключения</Display>
      </header>
      <div className="prov__sheet"><div className="prov__scroll scroll-fade">
        <ul className="prov__list" aria-busy={!providers}>
          {PROVIDERS.map((id, n) => <Row key={id} id={id} n={n} info={providers?.find((p) => p.id === id)} />)}
        </ul>
        <section className="prov__box" aria-label="Песочница">
          <span className="prov__boxicon" aria-hidden="true"><FlaskIcon /></span>
          <h2 className="prov__boxname"><Kin>Песочница</Kin></h2>
          <p className="prov__boxtext">
            <StatusMark tone={box.busy ? 'wait' : box.info?.ready ? 'ok' : 'warn'}>{box.busy ? 'Проверяю' : box.info?.ready ? 'Готова' : 'Не готова'}</StatusMark>
            <span>{sandboxText(box)}</span>
          </p>
          {(canPrepare(box.info) || box.busy === 'prepare') && <Button tone="yellow" size="sm" icon={<DownloadIcon />} busy={box.busy === 'prepare'} onClick={box.prepare}>Скачать образы</Button>}
        </section>
      </div></div>
      <div className="prov__foot">
        <Button tone="ink" size="lg" icon={<RefreshIcon />} busy={!providers || box.busy === 'check'} onClick={again}>Проверить снова</Button>
        <Button tone="pink" size="lg" icon={<CheckIcon />} slashes className="prov__done" onClick={() => act.goBack()}>{from === 'new' ? 'Вернуться к делу' : ready === 3 ? 'Всё готово' : 'Готово'}</Button>
      </div>
    </Screen>
  );
}
