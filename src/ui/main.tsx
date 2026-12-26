import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { startSound } from './sound.ts';
import { act, getApp, player } from './store.ts';

Object.assign(window, { act, getApp, player });
startSound();
createRoot(document.getElementById('root')!).render(<App />);
