import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { highlightLines, langOf, parseDiff, type Lang, type Token } from './highlight.ts';
import './CodeView.css';

const Tokens = ({ line }: { line: Token[] }) => (line.length ? line.map((t, i) => (t.kind ? <span key={i} className={`t-${t.kind}`}>{t.text}</span> : t.text)) : ' ');

interface Props {
  code: string;
  /** Имя файла: по нему выбирается язык и подпись для диктора. */
  file: string;
  lang?: Lang;
  /** code это unified diff. */
  diff?: boolean;
  /** Номер первой строки, если показан фрагмент. */
  start?: number;
  /** Строки обвинения: [первая, последняя]. Просмотр сразу прокручен к ним. */
  mark?: readonly [number, number] | null;
  markLabel?: string;
  /** Переносить длинные строки вместо горизонтальной прокрутки внутри блока. */
  wrap?: boolean;
  size?: 'md' | 'lg';
  className?: string;
}

/** Код на тушевом фоне. Прокрутка только внутри блока, страница не едет. */
export const CodeView = memo(function CodeView({ code, file, lang = langOf(file), diff, start = 1, mark, markLabel = 'Строка обвинения', wrap, size = 'md', className = '' }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [from, to] = mark ?? [0, 0];
  useLayoutEffect(() => {
    const box = ref.current, row = box?.querySelector<HTMLElement>('[data-mark]');
    if (box && row) box.scrollTop = row.offsetTop - box.clientHeight / 3;
  }, [code, from, to]);

  const rows = useMemo(() => {
    if (diff) {
      return parseDiff(code).map((r, i) => {
        if (r.kind === 'file' || r.kind === 'hunk') return <tr key={i} className={`cv__${r.kind}`}><td colSpan={4}>{r.text}</td></tr>;
        const sign = { add: '+', del: '−', ctx: '' }[r.kind];
        return (
          <tr key={i} className={`cv__row cv__row--${r.kind}`}>
            <td className="cv__n" data-n={r.old ?? ''} /><td className="cv__n" data-n={r.new ?? ''} />
            <td className="cv__sign">{sign && <span aria-label={r.kind === 'add' ? 'добавлено' : 'удалено'}>{sign}</span>}</td>
            <td className="cv__code"><Tokens line={highlightLines(r.text, langOf(file))[0]!} /></td>
          </tr>
        );
      });
    }
    return highlightLines(code.replace(/\n$/, ''), lang).map((line, i) => {
      const n = start + i, hot = n >= from && n <= to;
      return (
        <tr key={i} className={`cv__row ${hot ? 'cv__row--hot' : ''}`} data-mark={hot || undefined}>
          <td className="cv__n" data-n={n} /><td className="cv__sign">{hot && <span aria-label={markLabel}>▶</span>}</td>
          <td className="cv__code"><Tokens line={line} /></td>
        </tr>
      );
    });
  }, [code, diff, file, lang, start, from, to, markLabel]);

  return (
    <div className={`cv cv--${size} ${wrap ? 'cv--wrap' : ''} ${className}`} ref={ref} tabIndex={0} role="region" aria-label={`${diff ? 'Изменения' : 'Код'}: ${file}`}>
      <table role="presentation"><tbody>{rows}</tbody></table>
    </div>
  );
});
