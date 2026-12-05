// Exposes the GreenRank API only to the browser's own greenrank:// pages, never to websites.
const { contextBridge, ipcRenderer } = require('electron');
if (location.protocol === 'greenrank:') {
  contextBridge.exposeInMainWorld('gr', {
    search: q => ipcRenderer.invoke('gr:search', q),
    carbon: u => ipcRenderer.invoke('gr:carbon', u),
    history: () => ipcRenderer.invoke('gr:history'),
    clearHistory: () => ipcRenderer.invoke('gr:clearHistory'),
    deleteHistory: at => ipcRenderer.invoke('gr:deleteHistory', at),
    bookmarks: () => ipcRenderer.invoke('gr:bookmarks'),
    stats: () => ipcRenderer.invoke('gr:stats'),
    settings: patch => ipcRenderer.invoke('gr:settings', patch)
  });
}
