import type { ReactNode } from 'react';
import { Splat } from './Backdrop.tsx';
import './Paper.css';

/** Лист бумаги. torn: рваные края. Текст внутри остаётся резким, фильтр только на подложке. */
export function Paper({ torn, tape, children, className = '' }: { torn?: boolean; tape?: boolean; children: ReactNode; className?: string }) {
  return (
    <div className={`paper ${torn ? 'paper--torn' : ''} ${className}`}>
      <i className="paper__sheet" aria-hidden="true" />
      {tape && <Tape />}
      <div className="paper__in">{children}</div>
    </div>
  );
}

export const Tape = ({ className = '' }: { className?: string }) => <i className={`tape ${className}`} aria-hidden="true" />;

/** Канцелярский зажим */
export const Clip = ({ className = '' }: { className?: string }) => (
  <svg className={`clip ${className}`} viewBox="0 0 110 124" aria-hidden="true">
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d="M29 104 47 34C38 8 72 8 63 34l18 70" stroke="#fff" strokeWidth="13" />
      <path d="M29 104 47 34C38 8 72 8 63 34l18 70" stroke="#08090d" strokeWidth="8.500" />
      <path d="M29 104 47 34C38 8 72 8 63 34l18 70" stroke="#a9a7ad" strokeWidth="4" />
    </g>
    <path d="M18 56h74l14 52-5 10H9l-5-10z" fill="#17181f" stroke="#fff" strokeWidth="9" strokeLinejoin="round" />
    <path d="M18 56h74l14 52-5 10H9l-5-10z" fill="#17181f" stroke="#08090d" strokeWidth="4" strokeLinejoin="round" />
    <path d="M22 61h66l3 9H19z" fill="#4a4c5a" /><path d="M6 107h98l-3 8H10z" fill="#33353f" />
    <path d="m26 76-7 24M34 76l-5 24M84 76l7 24M76 76l5 24M42 76l-2 24M68 76l2 24" stroke="#5e6070" strokeWidth="1.800" />
    <g fill="none" strokeLinecap="round"><path d="M27 111 42 54M83 111 68 54" stroke="#08090d" strokeWidth="9" /><path d="M27 111 42 54M83 111 68 54" stroke="#cfcdd2" strokeWidth="4.500" /></g>
  </svg>
);

/** Кремовая папка дела: стопка листов, зажим, брызги. scroll: длинное содержимое прокручивается внутри. */
export function Folder({ children, clip = true, scroll, footer, splat = 3, className = '' }: {
  children: ReactNode; clip?: boolean; scroll?: boolean;
  /** Прибитый низ папки: главная кнопка не уезжает при прокрутке. */
  footer?: ReactNode;
  splat?: number; className?: string;
}) {
  return (
    <div className={`folder ${className}`}>
      <span className="folder__stack" aria-hidden="true"><i /><i /><i /></span>
      <div className="folder__sheet">
        <Splat seed={splat} className="folder__splat folder__splat--a" /><Splat seed={splat + 4} className="folder__splat folder__splat--b" />
        <div className={`folder__in ${scroll ? 'folder__in--scroll scroll-fade' : ''}`} tabIndex={scroll ? -1 : undefined}>{children}</div>
        {footer && <div className="folder__foot">{footer}</div>}
      </div>
      {clip && <Clip className="folder__clip" />}
    </div>
  );
}

/** Строка-ячейка со срезанными углами: основа списков на бумаге. */
export function Cell({ children, className = '', hot, dark }: { children: ReactNode; className?: string; hot?: boolean; dark?: boolean }) {
  return <div className={`cell ${hot ? 'cell--hot' : ''} ${dark ? 'cell--dark' : ''} ${className}`}>{children}</div>;
}
