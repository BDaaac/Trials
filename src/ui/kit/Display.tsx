import { Fragment, type CSSProperties } from 'react';
import './Display.css';

export type DisplaySize = 'hero' | 'xl' | 'lg' | 'md' | 'sm';
export type Slab = 'yellow' | 'pink' | 'ink' | 'paper';

interface Props {
  children: string;
  as?: 'h1' | 'h2' | 'h3' | 'p' | 'span' | 'div';
  size?: DisplaySize;
  /** Подложка. bolt добавляет зубец-молнию слева, under розовый росчерк снизу. */
  slab?: Slab;
  bolt?: boolean;
  under?: boolean;
  /** Подъём строки вправо в градусах. По умолчанию 3 у подложек и 0 у голого текста. */
  tilt?: number;
  className?: string;
  id?: string;
}

/**
 * Слова кинетического набора. Sofia Sans шире раскадровки, поэтому сжимаем до 72 %.
 * Сжатие сделано растяжением по высоте при меньшем кегле: ширина в раскладке остаётся честной и работают переносы.
 */
export function Kin({ children }: { children: string }) {
  return children.split(/\s+/).filter(Boolean).map((w, i) => (
    <Fragment key={i}>{i > 0 && ' '}<span className="kw">{w}</span></Fragment>
  ));
}

export function Display({ children, as: Tag = 'h2', size = 'lg', slab, bolt, under, tilt, className = '', id }: Props) {
  const rise = tilt ?? (slab ? 3 : 0);
  const cls = ['display', `display--${size}`, slab && `display--slab display--${slab}`, bolt && 'display--bolt', className].filter(Boolean).join(' ');
  return (
    <Tag className={cls} id={id} style={{ '--tilt': `${-rise}deg` } as CSSProperties}>
      {slab && (
        <span className="slab" aria-hidden="true">
          {under && <i className="slab__under" />}
          <i className="slab__shadow" />
          <i className="slab__edge" />
          <i className="slab__fill" />
        </span>
      )}
      <span className="display__text"><Kin>{children}</Kin></span>
      {under && !slab && <i className="display__swash" aria-hidden="true" />}
    </Tag>
  );
}
