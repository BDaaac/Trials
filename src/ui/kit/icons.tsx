// Свои значки: сетка 24, штрих 2.2, квадратные концы. Цвет берут у текста, размер 1em, если не задан стилями.
import type { ReactNode, SVGProps } from 'react';

const icon = (paths: ReactNode, fill = false) => function Icon(p: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" focusable="false"
      fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="2.2" strokeLinejoin="miter" {...p}>{paths}</svg>
  );
};

export const FolderIcon = icon(<path d="M2.5 19.5v-15h7l2.4 3h9.6v12z" />);
export const BranchIcon = icon(<><circle cx="6.5" cy="5" r="2.6" /><circle cx="6.5" cy="19" r="2.6" /><circle cx="17.5" cy="7.5" r="2.6" /><path d="M6.5 7.6v8.8M17.5 10c0 4-11 2.500-11 6.400" /></>);
export const RepoIcon = icon(<><path d="M12 1.500 22.500 12 12 22.500 1.500 12z" fill="var(--pink)" stroke="none" /><g stroke="#fff" strokeWidth="1.700"><path d="M10 7.500v9M10 9.500l4.500 3" /><circle cx="10" cy="7.300" r="1.400" fill="#fff" /><circle cx="10" cy="16.700" r="1.400" fill="#fff" /><circle cx="15" cy="12.800" r="1.400" fill="#fff" /></g></>);
export const GearIcon = icon(<path fillRule="evenodd" d="M10 1.500h4l.6 3 1.900.8 2.600-1.700 2.800 2.800-1.700 2.600.8 1.900 3 .6v4l-3 .6-.8 1.900 1.700 2.600-2.800 2.800-2.600-1.700-1.900.8-.6 3h-4l-.6-3-1.900-.8-2.600 1.700-2.800-2.800 1.700-2.600-.8-1.900-3-.6v-4l3-.6.8-1.900L2.100 6.400l2.800-2.800 2.600 1.700 1.900-.8zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" transform="translate(1.100 1.100) scale(.91)" />, true);
export const CheckIcon = icon(<path d="m4 12.500 5.500 5.500L20.500 5.500" strokeWidth="3.600" />);
export const CrossIcon = icon(<path d="M5 5l14 14M19 5 5 19" strokeWidth="3.400" />);
export const CloseIcon = icon(<path d="M5 5l14 14M19 5 5 19" strokeWidth="2.600" />);
export const ArrowLeftIcon = icon(<path d="M22 12H4M11 4.500 3.500 12l7.500 7.500" strokeWidth="2.800" />);
export const ArrowRightIcon = icon(<path d="M2 12h18M13 4.500l7.500 7.500-7.500 7.500" strokeWidth="2.800" />);
export const ArrowUpRightIcon = icon(<path d="M5 19 18.500 5.500M8 5h11v11" strokeWidth="2.800" />);
export const ChevronIcon = icon(<path d="m8 4 8 8-8 8" strokeWidth="2.800" />);
export const ChevronsIcon = icon(<path d="M3 3h5l6 9-6 9H3l6-9zM12 3h5l6 9-6 9h-5l6-9z" />, true);
export const ChevronDownIcon = icon(<path d="M4 7h16l-8 11z" />, true);
export const PlayIcon = icon(<path d="M5 2.500 21 12 5 21.500z" />, true);
export const PauseIcon = icon(<path d="M5 3h5v18H5zM14 3h5v18h-5z" />, true);
export const StopIcon = icon(<path d="M4 4h16v16H4z" />, true);
export const NextIcon = icon(<path d="M3 3 15 12 3 21zM17 3h4v18h-4z" />, true);
export const PrevIcon = icon(<path d="M21 3 9 12l12 9zM3 3h4v18H3z" />, true);
export const LiveIcon = icon(<><circle cx="12" cy="12" r="2.200" fill="currentColor" /><path d="M7.800 7.800a6 6 0 0 0 0 8.400M16.200 7.800a6 6 0 0 1 0 8.400M4.700 4.700a10.300 10.300 0 0 0 0 14.600M19.300 4.700a10.300 10.300 0 0 1 0 14.600" /></>);
export const RefreshIcon = icon(<path d="M20 5v5h-5M4 19v-5h5M19.400 10A8 8 0 0 0 5.600 7M4.600 14a8 8 0 0 0 13.800 3" strokeWidth="2.600" />);
export const SaveIcon = icon(<path d="M3 3h14l4 4v14H3zM7 3v6h9V3M7 21v-7h10v7" />);
export const DownloadIcon = icon(<path d="M12 2v12M6.500 9.500 12 15l5.500-5.500M3 16v5.500h18V16" strokeWidth="2.600" />);
export const TerminalIcon = icon(<path d="M2 4h20v16H2zM6 9l3.500 3L6 15M12 15.500h5.500" />);
export const LockIcon = icon(<path fillRule="evenodd" d="M7 10V7a5 5 0 0 1 10 0v3h2.500v12h-15V10zm2.600 0h4.800V7a2.400 2.400 0 0 0-4.800 0zM12 14a1.700 1.700 0 0 0-.9 3.100V19h1.800v-1.900A1.700 1.700 0 0 0 12 14z" />, true);
export const FileIcon = icon(<path d="M4 2h10l6 6v14H4zM14 2v6h6" />);
export const DocIcon = icon(<path d="M4 2h11l5 5v15H4zM8 10h8M8 14h8M8 18h5" />);
export const SearchIcon = icon(<><circle cx="10" cy="10" r="6.500" strokeWidth="2.600" /><path d="m15 15 7 7" strokeWidth="3.600" /></>);
export const FlaskIcon = icon(<><path d="M9 2h6M10 2v7L3.500 20.500h17L14 9V2" /><path d="M7 15h10l3 5H4z" fill="currentColor" stroke="none" /></>);
export const LayersIcon = icon(<path d="m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5" />);
export const ScaleIcon = icon(<path d="M12 2v19M6 21.500h12M4 6h16M4 6 1.500 14h6L4 6zM20 6l-3.500 8h6L20 6zM1.500 14a3 3 0 0 0 6 0M16.500 14a3 3 0 0 0 6 0" strokeWidth="1.900" />);
export const GavelIcon = icon(<path d="m12.500 1.500 6 6-2 2-6-6zM5 9l2-2 6 6-2 2zM8.500 6 12 2.500l5 5-3.500 3.500zM12.500 10.500l9 9-2 2-9-9zM2 19h10v3H2z" />, true);
export const WarnIcon = icon(<><path d="M12 2.500 22.500 21h-21z" /><path d="M12 9v6M12 16.800v2" strokeWidth="2.600" /></>);
export const QuestionIcon = icon(<path d="M7 8a5 5 0 1 1 7.500 4.300c-1.700 1-2.500 1.700-2.500 3.700M12 18.500V22" strokeWidth="3.200" />);
export const BoxIcon = icon(<path d="m12 1.800 9 5v10.400l-9 5-9-5V6.800zM3 6.800l9 5 9-5M12 11.800v10.400" />);
export const SlidersIcon = icon(<><path d="M2 5h20M2 12h20M2 19h20" /><g fill="var(--icon-bg, #f5f0e6)"><circle cx="16" cy="5" r="2.600" /><circle cx="7" cy="12" r="2.600" /><circle cx="14" cy="19" r="2.600" /></g></>);
export const TextSizeIcon = icon(<path d="M1 20 7 4h2.500l6 16h-3l-1.500-4H5.400L4 20zm5.300-6.500h3.900L8.200 8zM16 20l3-9h1.700l3 9h-2l-.6-2h-2.600l-.6 2zm3-3.600h1.700l-.8-2.900z" />, true);
export const SpeechIcon = icon(<><path d="M2 3h20v14H11l-5 5v-5H2z" /><path d="M7 10h.1M12 10h.1M17 10h.1" strokeWidth="3" strokeLinecap="round" /></>);
export const RunIcon = icon(<><circle cx="17" cy="3.700" r="2.500" fill="currentColor" stroke="none" /><path d="M9 7.500 14.500 7l-3 6.500 4 2.500-1.500 6M11.500 13.500 9.500 17.500H4.500M14.500 7l2.500 4h4M1 8h5M0 12h5" strokeWidth="2.600" /></>);
export const FlashIcon = icon(<path d="M12 0c.9 7 2.500 9.800 9 12-6.500 2.200-8.100 5-9 12-.9-7-2.500-9.800-9-12 6.500-2.200 8.100-5 9-12zM3 2l3.500 4L3 4.500zM21 22l-3.500-4 3.500 1.500zM21 2l-3.500 4L21 4.500zM3 22l3.500-4L3 19.500z" />, true);
export const SoundIcon = icon(<><path d="M2 8.500h5L13 3v18l-6-5.500H2z" fill="currentColor" /><path d="M16.500 8a5.500 5.500 0 0 1 0 8M19.500 5a10 10 0 0 1 0 14" /></>);
export const WindowIcon = icon(<path d="M2 3h20v18H2zM2 8h20M16 5.500h3" />);
export const PulseIcon = icon(<path d="M1 12h5l2-6 4 13 3.500-11 2 4H23" />);
export const TimerIcon = icon(<><circle cx="12" cy="13.500" r="8.500" /><path d="M12 8.500v5l3.500 2M9 1.500h6" /></>);
export const TrashIcon = icon(<path d="M3 6h18M9 6V2.500h6V6M5.500 6l1 16h11l1-16M10 10v8M14 10v8" />);
export const EyeIcon = icon(<><path d="M1.500 12C6 5 18 5 22.500 12 18 19 6 19 1.500 12z" /><circle cx="12" cy="12" r="3" fill="currentColor" /></>);
export const EyeOffIcon = icon(<><path d="M1.500 12C6 5 18 5 22.500 12 18 19 6 19 1.500 12z" /><path d="M4 21 20 3" strokeWidth="2.800" /></>);
export const LinkIcon = icon(<path d="M6 12h12M14 3v5M10 3v5M6 8h12v5a6 6 0 0 1-12 0zM12 19v5" />);
export const PeopleIcon = icon(<><circle cx="12" cy="6" r="3.500" /><path d="M5 21c0-5 3-8 7-8s7 3 7 8M4 11a2.500 2.500 0 1 1 1-4.800M20 11a2.500 2.500 0 1 0-1-4.800M1 18c0-2.500 1-4 2.500-4.500M23 18c0-2.500-1-4-2.500-4.500" /></>);
export const DotsIcon = icon(<path d="M3 10h4v4H3zM10 10h4v4h-4zM17 10h4v4h-4z" />, true);
export const MinusIcon = icon(<path d="M3 12h18" strokeWidth="4" />);

/** Крутящееся кольцо ожидания. При снижении движения замирает, поэтому рядом всегда нужен текст. */
export function Spinner(p: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" className="spinner" {...p}>
      {Array.from({ length: 8 }, (_, i) => <rect key={i} x="10.500" y="1" width="3" height="6" fill="currentColor" opacity={0.2 + i * 0.11} transform={`rotate(${i * 45} 12 12)`} />)}
    </svg>
  );
}

const GEAR = Array.from({ length: 8 }, (_, i) => `rotate(${i * 45} 98 118)`);

/** Знак приложения: заводной ворон в короне. */
export function RavenMark({ title, ...p }: SVGProps<SVGSVGElement> & { title?: string }) {
  const body = 'M82 56C90 38 110 30 130 34c15 3 25 10 30 20 14 1 29 5 38 14-13-2-25 1-38 8 1 14-5 24-9 36l-9 26c-6 18-20 30-38 35l-3 13-10-12-20 22 3-20-31 27 11-27-33 18 18-30-33 8 27-26-25-2 33-20-17-8 29-16-11-10 23-12-5-12z';
  return (
    <svg viewBox="-4 -8 212 226" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title} {...p}>
      <g stroke="#fff" strokeWidth="11" strokeLinejoin="round" fill="#fff"><path d={body} /><path d="m84 40-9-32 20 14 11-22 13 21 19-13-2 32z" /><path d="M112 172v26M126 164l4 32M98 200h26M118 198h24" strokeWidth="14" /></g>
      <path d="M112 170v28M126 162l4 34M98 201l14-5 13 5M118 199l12-5 14 4" fill="none" stroke="#08090d" strokeWidth="5" />
      <path d={body} fill="#17151d" stroke="#08090d" strokeWidth="3" strokeLinejoin="round" />
      <g fill="#5a5366">
        <path d="M84 74c-14 8-24 16-32 28 14-6 26-10 36-10zM74 98c-16 8-30 18-38 32 16-6 30-9 42-9zM72 124c-16 7-28 16-38 30 17-6 32-10 44-10zM80 148c-12 8-22 18-28 30 14-8 26-14 36-16zM98 158c-10 8-16 16-20 26 12-7 20-12 28-18z" />
        <path d="M92 56c8-12 22-18 36-16-14 4-24 11-31 22zM132 92c-2 12-6 20-12 28 10-4 17-11 21-20zM138 116c-3 12-9 20-18 27 10-1 17-6 21-14z" />
      </g>
      <g fill="#8d8499"><path d="M80 84c-8 5-14 10-19 16 8-3 15-5 22-6zM68 108c-9 5-17 11-22 18 9-4 18-5 25-5zM68 134c-8 4-15 10-20 17 9-4 17-6 24-7z" /></g>
      <path d="M158 53c14 1 30 6 40 15-13-2-26 1-39 8-5-7-6-15-1-23z" fill="#3c3744" stroke="#08090d" strokeWidth="3" />
      <path d="M162 58c11 1 20 4 28 7-10-1-20 0-29 3z" fill="#a39bae" />
      <g fill="#caa257" stroke="#08090d" strokeWidth="3.500" strokeLinejoin="round">
        <path d="m84 40-9-32 20 14 11-22 13 21 19-13-2 32c-17-7-36-7-52 0z" />
        <path d="M84 40c16-7 35-7 52 0l-1 7c-16-6-34-6-50 0z" fill="#f3d58c" />
      </g>
      <g fill="#ff007f" stroke="#08090d" strokeWidth="2"><circle cx="106" cy="22" r="4" /></g>
      <circle cx="136" cy="60" r="15" fill="#f3d58c" stroke="#08090d" strokeWidth="3.500" />
      <circle cx="136" cy="60" r="10" fill="#ff007f" stroke="#08090d" strokeWidth="2.500" />
      <circle cx="136" cy="60" r="4" fill="#08090d" /><path d="M129 57c1-3 4-5 7-5" stroke="#fff" strokeWidth="2.500" fill="none" />
      <path d="M126 73c-6 12-9 20-14 29" fill="none" stroke="#caa257" strokeWidth="3" strokeDasharray="4 2.500" />
      <g fill="#caa257" stroke="#08090d" strokeWidth="2.500">
        {GEAR.map((t) => <rect key={t} x="93" y="94" width="10" height="12" transform={t} />)}
        <circle cx="98" cy="118" r="18" /><circle cx="98" cy="118" r="10" fill="#17151d" />
        <path d="M98 108v20M88 118h20" /><circle cx="98" cy="118" r="4" fill="#f3d58c" />
      </g>
    </svg>
  );
}
