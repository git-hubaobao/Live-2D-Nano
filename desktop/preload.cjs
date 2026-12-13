const { contextBridge, ipcRenderer } = require('electron');

const platform = process.platform;
const shortcutLabel = platform === 'darwin' ? '⌘⇧L' : 'Ctrl+Shift+L';

contextBridge.exposeInMainWorld('nanoDesktop', {
  isDesktop: true,
  platform,
  shortcutLabel,
  ...(process.argv.includes('--nano-studio-settings') ? {
    setStudioTheme: (mode) => ipcRenderer.invoke('studio:theme', mode),
    saveOriginal: (dataUrl) => ipcRenderer.invoke('studio:save-original', dataUrl),
    getApiSettings: (provider) => ipcRenderer.invoke('studio:api-settings:get', provider),
    saveApiSettings: (input) => ipcRenderer.invoke('studio:api-settings:save', input),
    getNetworkSettings: () => ipcRenderer.invoke('studio:network:get'),
    saveNetworkSettings: (input) => ipcRenderer.invoke('studio:network:save', input),
    checkNetwork: (input) => ipcRenderer.invoke('studio:network:check', input),
    getApiModels: (input) => ipcRenderer.invoke('studio:api-models:list', input),
  } : {}),
  moveWindowBy: (dx, dy) => ipcRenderer.send('desktop:move-by', dx, dy),
  resizeWindowBy: (factor) => ipcRenderer.send('desktop:resize-by', factor),
  setClickThrough: (locked) => ipcRenderer.send('desktop:click-through', locked),
  closeWindow: () => ipcRenderer.send('desktop:close'),
  onGlobalCursor: (cb) => {
    const handler = (_ev, payload) => cb(payload);
    ipcRenderer.on('desktop:cursor', handler);
    return () => ipcRenderer.removeListener('desktop:cursor', handler);
  },
  onClickThroughChanged: (cb) => {
    const handler = (_ev, locked) => cb(Boolean(locked));
    ipcRenderer.on('desktop:click-through-state', handler);
    return () => ipcRenderer.removeListener('desktop:click-through-state', handler);
  },
});
