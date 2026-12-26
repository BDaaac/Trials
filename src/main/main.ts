import { spawn } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import {
  app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, Notification, protocol, session, Tray, utilityProcess, type UtilityProcess,
} from 'electron';
import type { CourtEvent, ProviderId } from '../core/events.ts';
import { cleanModels, DEFAULT_SETTINGS, type Settings } from '../shared/api.ts';

const ROOT = app.getAppPath();
const UI = join(ROOT, 'dist/ui');
const RES = app.isPackaged ? process.resourcesPath : join(ROOT, 'resources');
const ICON = join(RES, 'icon.png');
const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm',
};
// Отдельная папка данных для проверок: node_modules/.bin/electron . --data=C:\путь
const custom = process.argv.find((a) => a.startsWith('--data='))?.slice(7);
if (custom) app.setPath('userData', resolve(custom));
const DATA = app.getPath('userData');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.enableSandbox();

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

// ——— Процесс движка ———

let engine: UtilityProcess | null = null;
let callId = 0;
const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
let active: string | null = null;
let rechecking = false;

function startEngine(): void {
  engine = utilityProcess.fork(join(ROOT, 'dist/main/engine.js'), [DATA, join(RES, 'demo'), join(RES, 'characters')], { serviceName: 'THE COURT engine', stdio: 'ignore' });
  engine.on('message', (m: { event: CourtEvent } | { id: number; ok: boolean; value?: unknown; error?: string }) => {
    if ('event' in m) return onEvent(m.event);
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.ok) w?.resolve(m.value);
    else w?.reject(new Error(m.error));
  });
  engine.on('exit', () => {
    engine = null;
    active = null;
    for (const w of waiting.values()) w.reject(new Error('Движок перезапущен. Дело сохранено, его можно продолжить.'));
    waiting.clear();
    if (!quitting) setTimeout(startEngine, 500);
  });
}

function ask<T = unknown>(method: string, ...args: unknown[]): Promise<T> {
  return new Promise((resolveCall, reject) => {
    if (!engine) return reject(new Error('Движок запускается, повторите через секунду.'));
    const id = ++callId;
    waiting.set(id, { resolve: resolveCall, reject });
    engine.postMessage({ id, method, args });
  });
}

function onEvent(e: CourtEvent): void {
  win?.webContents.send('court:event', e);
  const end = e.type === 'CASE_COMPLETED' || e.type === 'CASE_STOPPED' || e.type === 'CASE_PAUSED';
  const begin = e.type === 'CASE_OPENED' || e.type === 'CASE_RESUMED';
  if (begin || (end && active === e.caseId)) {
    active = end ? null : e.caseId;
    updateTray();
  }
  const away = !win || !win.isVisible() || win.isMinimized() || !win.isFocused();
  if (away && (e.type === 'CASE_COMPLETED' || e.type === 'CASE_PAUSED')) {
    const n = new Notification({
      title: `Дело ${e.caseId}`, icon: ICON,
      body: e.type === 'CASE_COMPLETED' ? 'Заседание закрыто. Вердикт готов.' : 'Заседание приостановлено, нужно ваше решение.',
    });
    n.on('click', showWindow);
    n.show();
  }
}

// ——— Настройки ———

const settingsFile = join(DATA, 'settings.json');
let settings: Settings = DEFAULT_SETTINGS;

function loadSettings(): void {
  try {
    settings = { ...DEFAULT_SETTINGS, ...JSON.parse(readFileSync(settingsFile, 'utf8')) };
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(s: Settings): void {
  // Берём только известные поля известных типов: окно не должно писать в файл что угодно.
  settings = Object.fromEntries(Object.entries(DEFAULT_SETTINGS).map(([k, d]) => {
    const v = s[k as keyof Settings];
    return [k, typeof v === typeof d ? v : d];
  })) as unknown as Settings;
  settings.models = cleanModels(settings.models);
  writeFileSync(`${settingsFile}.tmp`, JSON.stringify(settings, null, 2));
  renameSync(`${settingsFile}.tmp`, settingsFile);
}

// ——— Команды окна ———

async function saveText(defaultName: string, content: string, filter: Electron.FileFilter): Promise<string | null> {
  const r = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('documents'), defaultName), filters: [filter] });
  if (r.canceled || !r.filePath) return null;
  writeFileSync(r.filePath, content, 'utf8');
  return r.filePath;
}

const LOCAL: Record<string, (...a: any[]) => unknown> = {
  version: () => app.getVersion(),
  getSettings: () => settings,
  setSettings: saveSettings,
  async pickRepo() {
    const r = await dialog.showOpenDialog(win!, { title: 'Папка проекта', properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0]!;
  },
  async login(id: ProviderId) {
    const cmd = await ask<string[] | null>('loginCommand', id);
    if (!cmd) throw new Error('Программа не установлена.');
    // Вход идёт в отдельном окне официального клиента. Приложение не видит, что туда вводят.
    // start открывает настоящую консоль с вводом; команда целиком наша, из интерфейса в неё ничего не попадает.
    spawn('cmd.exe', ['/d', '/c', 'start', 'THE COURT', ...cmd], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
  },
  async savePatch(id: string, claimId: string) {
    const text = await ask<string | null>('artifact', id, 'patch', claimId);
    if (!text) throw new Error('Для этого обвинения исправления нет.');
    return saveText(`court-${id}-${claimId}.patch`, text, { name: 'Патч', extensions: ['patch'] });
  },
  async saveReport(id: string, format: 'md' | 'sarif') {
    const text = await ask<string>('report', id, format);
    return saveText(`court-${id}.${format}`, text, { name: format === 'md' ? 'Markdown' : 'SARIF', extensions: [format] });
  },
  // Окно не получает доступа к буферу обмена: текст собирает движок, кладёт приложение.
  async copyBrief(id: string, claimId: string) {
    clipboard.writeText(await ask<string>('brief', id, claimId));
  },
  async recheck(id: string) {
    rechecking = true;
    try {
      return await ask('recheck', id);
    } finally {
      rechecking = false;
    }
  },
};
const REMOTE = new Set(['providers', 'sandbox', 'prepareSandbox', 'inspectRepo', 'previewSnapshot', 'listCases', 'openCase', 'startCase',
  'stopCase', 'resumeCase', 'retryProvider', 'waiveProvider', 'deleteCase', 'artifact']);

ipcMain.handle('court', async (e, method: string, args: unknown[]) => {
  if (e.senderFrame?.url.startsWith('app://court/') !== true) throw new Error('Чужое окно.');
  if (Object.hasOwn(LOCAL, method)) return LOCAL[method]!(...args);
  if (REMOTE.has(method)) return ask(method, ...args);
  throw new Error('Неизвестная команда.');
});

// ——— Окно ———

function serveUi(): void {
  protocol.handle('app', async (req) => {
    const { host, pathname } = new URL(req.url);
    const file = resolve(UI, `.${decodeURIComponent(pathname === '/' ? '/index.html' : pathname)}`);
    if (host !== 'court' || !file.startsWith(UI + sep) || !existsSync(file)) return new Response(null, { status: 404 });
    // Файлы целиком из памяти: поток net.fetch обрывался, когда окно просило один шрифт дважды.
    return new Response(await readFile(file), { headers: { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' } });
  });
  // У интерфейса нет причин ходить в сеть: всё, кроме собственных файлов, запрещено.
  session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(app|file|data|blob|devtools):/.test(d.url) }));
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440, height: 860, minWidth: 1100, minHeight: 680, backgroundColor: '#08090D', show: false, icon: ICON, title: 'THE COURT',
    autoHideMenuBar: true,
    webPreferences: { preload: join(ROOT, 'src/main/preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('render-process-gone', () => win?.reload());
  win.once('ready-to-show', () => {
    win?.maximize();
    win?.show();
  });
  const hidden = (h: boolean) => () => win?.webContents.send('court:hidden', h);
  win.on('minimize', hidden(true));
  win.on('hide', hidden(true));
  win.on('restore', hidden(false));
  win.on('show', hidden(false));
  win.on('close', onClose);
  win.on('closed', () => (win = null));
  void win.loadURL('app://court/index.html');
}

function onClose(e: Electron.Event): void {
  if (quitting || !active) return;
  e.preventDefault();
  let choice = settings.onClose === 'background' ? 0 : settings.onClose === 'stop' ? 1 : -1;
  if (choice < 0) {
    choice = dialog.showMessageBoxSync(win!, {
      type: 'question', title: 'THE COURT', message: `Дело ${active} ещё идёт.`,
      detail: 'Проверка может продолжаться в фоне: значок останется возле часов. Полученные ответы сохранятся в любом случае.',
      buttons: ['Продолжать в фоне', 'Остановить и выйти', 'Отмена'], defaultId: 0, cancelId: 2, noLink: true,
    });
  }
  if (choice === 0) win?.hide();
  if (choice === 1) void quit();
}

function showWindow(): void {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function updateTray(): void {
  if (!active && (!tray || win?.isVisible())) {
    tray?.destroy();
    tray = null;
    return;
  }
  tray ??= new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 })).on('click', showWindow);
  tray.setToolTip(active ? `THE COURT: идёт дело ${active}` : 'THE COURT');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Открыть зал суда', click: showWindow },
    { label: active ? `Остановить дело ${active}` : 'Нет активных дел', enabled: !!active, click: () => active && void ask('stopCase', active) },
    { type: 'separator' },
    { label: 'Выйти', click: () => void quit() },
  ]));
}

async function quit(): Promise<void> {
  if (quitting) return;
  quitting = true;
  // Даём CLI завершиться, а журналу дописаться, но не держим выход вечно.
  await Promise.race([ask('shutdown').catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
  app.quit();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);
  app.on('before-quit', (e) => {
    if (!quitting && (active || rechecking)) {
      e.preventDefault();
      void quit();
    } else quitting = true;
  });
  app.on('window-all-closed', () => {
    if (!active) app.quit();
  });
  void app.whenReady().then(() => {
    app.setAppUserModelId('com.thecourt.app');
    loadSettings();
    serveUi();
    startEngine();
    createWindow();
  });
}
