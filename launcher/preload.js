
const { contextBridge, ipcRenderer } = require('electron');
const on = (channel) => (cb) => {
  const h = (_e, data) => cb(data);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};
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
  },
  game: {
    launch: (slug) => ipcRenderer.invoke('game:launch', slug),
    uninstall: (slug) => ipcRenderer.invoke('game:uninstall', slug),
    importFolder: () => ipcRenderer.invoke('game:importFolder'),
  },
  download: {
    start: (payload) => ipcRenderer.invoke('download:start', payload),
    list: () => ipcRenderer.invoke('download:list'),
    cancel: (id) => ipcRenderer.invoke('download:cancel', id),
    pin: (slug) => ipcRenderer.invoke('download:pin', slug),
    unpin: (slug) => ipcRenderer.invoke('download:unpin', slug),
    on: on('download:event'),
  },
  hosts: {
    resolve: (b) => ipcRenderer.invoke('hosts:resolve', b),
  },
  shell: {
    open: (url) => ipcRenderer.invoke('shell:open', url),
  },
  scrape: {
    state: () => ipcRenderer.invoke('scrape:state'),
    force: () => ipcRenderer.invoke('scrape:force'),
    onProgress: on('scrape:progress'),
    onCatalog: on('scrape:catalog'),
    onDone: on('scrape:done'),
  },
});
