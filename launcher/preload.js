// language: JavaScript, file: launcher/preload.js
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('plain', {
  window: {
    min: () => ipcRenderer.invoke('window:min'),
    max: () => ipcRenderer.invoke('window:max'),
    close: () => ipcRenderer.invoke('window:close'),
  },
  catalog: {
    get: () => ipcRenderer.invoke('catalog:get'),
    reload: () => ipcRenderer.invoke('catalog:reload'),
  },
  library: {
    list: () => ipcRenderer.invoke('library:list'),
    remove: (slug) => ipcRenderer.invoke('library:remove', slug),
    importFolder: (slug) => ipcRenderer.invoke('game:importFolder', slug),
  },
  install: (payload) => ipcRenderer.invoke('download:start', payload),
  downloads: {
    list: () => ipcRenderer.invoke('download:list'),
    cancel: (id) => ipcRenderer.invoke('download:cancel', id),
  },
  launch: (slug) => ipcRenderer.invoke('game:launch', slug),
  hosts: { resolve: (url) => ipcRenderer.invoke('hosts:resolve', url) },
  shell: { open: (url) => ipcRenderer.invoke('shell:open', url) },
  on: (channel, cb) => {
    const wrapped = (_e, ...args) => cb(...args);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
});
