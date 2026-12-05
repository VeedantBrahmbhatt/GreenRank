const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('browser', {
  act: msg => ipcRenderer.send('act', msg),
  on: (ch, fn) => { if (['state', 'found', 'focusOmnibox', 'openFind'].includes(ch)) ipcRenderer.on(ch, (_e, d) => fn(d)); }
});
