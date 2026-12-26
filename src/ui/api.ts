import type { CourtApi } from '../shared/api.ts';

declare global {
  interface Window {
    court?: CourtApi;
  }
}

function missing(): never {
  throw new Error('Нет моста с приложением.');
}

/** В приложении — мост Electron. В браузере при разработке — только демонстрация. */
export const api: CourtApi = window.court ?? (import.meta.env.DEV ? (await import('./mock.ts')).mockApi : missing());
