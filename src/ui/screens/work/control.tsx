import { useState } from 'react';
import { api } from '../../api.ts';
import { Backdrop, Button, Empty, Folder, Screen } from '../../kit/index.ts';
import { act, player } from '../../store.ts';
import './control.css';

/** Продолжить прерванное дело и вернуть показ к эфиру. */
export async function resumeCase(id: string): Promise<boolean> {
  const ok = await act.run(async () => { await api.resumeCase(id); return true; });
  if (ok) player.toLive();
  return !!ok;
}

/** Одна операция за раз: пока выполняется, её кнопка занята. */
export function useBusy() {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (name: string, work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(name);
    try {
      await work();
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

export function NoCase({ label }: { label: string }) {
  return (
    <Screen label={label} className="nocase" backdrop={<Backdrop seed={9} />}>
      <Folder>
        <Empty title="Дело не открыто" action={<p className="nocase__row"><Button tone="pink" onClick={() => act.go('new')}>Новое дело</Button><Button tone="paper" onClick={() => act.go('archive')}>Архив дел</Button></p>}>
          Начните новую проверку или откройте прошлую из архива.
        </Empty>
      </Folder>
    </Screen>
  );
}
