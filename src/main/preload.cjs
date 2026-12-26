// Мост между окном и приложением. Окно получает только эти функции, без доступа к Node и файлам.
const { contextBridge, ipcRenderer } = require('electron');

const METHODS = [
  'version', 'providers', 'login', 'sandbox', 'prepareSandbox', 'pickRepo', 'inspectRepo', 'previewSnapshot', 'listCases',
  'openCase', 'startCase', 'stopCase', 'resumeCase', 'retryProvider', 'waiveProvider', 'deleteCase', 'artifact', 'savePatch',
  'saveReport', 'copyBrief', 'recheck', 'getSettings', 'setSettings',
];
const listen = (channel) => (cb) => {
  const on = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, on);
  return () => ipcRenderer.removeListener(channel, on);
};

contextBridge.exposeInMainWorld('court', {
  ...Object.fromEntries(METHODS.map((m) => [m, (...args) => ipcRenderer.invoke('court', m, args)])),
  onEvent: listen('court:event'),
  onHostHidden: listen('court:hidden'),
});
