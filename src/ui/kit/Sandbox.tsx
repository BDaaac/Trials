import { useEffect, useState, type ReactNode } from 'react';
import type { SandboxInfo } from '../../shared/api.ts';
import { api } from '../api.ts';
import { act } from '../store.ts';

/** Ответ один на приложение: экраны 02 и 04 не запускают проверку Docker заново при каждом входе. */
let known: SandboxInfo | null = null;

export interface SandboxState {
  info: SandboxInfo | null;
  busy: 'check' | 'prepare' | null;
  error: string | null;
  check: () => void;
  prepare: () => void;
}

/** Песочница Docker: проверка и скачивание базовых образов по нажатию. */
export function useSandbox(): SandboxState {
  const [info, setInfo] = useState(known);
  const [busy, setBusy] = useState<SandboxState['busy']>(known ? null : 'check');
  const [error, setError] = useState<string | null>(null);
  const run = async (kind: 'check' | 'prepare') => {
    setBusy(kind);
    setError(null);
    try {
      known = await (kind === 'check' ? api.sandbox() : api.prepareSandbox());
      setInfo(known);
      if (kind === 'prepare' && known.ready) act.toast('Песочница готова');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(null);
  };
  useEffect(() => { if (!known) void run('check'); }, []);
  return { info, busy, error, check: () => void run('check'), prepare: () => void run('prepare') };
}

/** Docker запущен, не хватает только образов: приложение может помочь само. */
export const canPrepare = (i: SandboxInfo | null): boolean => !!i?.canPrepare;

export function sandboxText({ info, busy, error }: SandboxState): ReactNode {
  if (busy === 'prepare') return 'Скачиваю образы Python и Node. Это займёт несколько минут.';
  if (busy) return 'Проверяю Docker.';
  if (error) return `Проверить не удалось. ${error}`;
  if (info?.ready) return 'Тесты идут в Docker без сети и без доступа к вашим файлам.';
  return `${info?.problem ?? ''} Без песочницы спор пройдёт, но опыты не запустятся.`;
}
