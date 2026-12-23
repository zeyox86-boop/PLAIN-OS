const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('plc', {
  version: () => ipcRenderer.invoke('app:version'),
  platform: () => ipcRenderer.invoke('app:platform'),
  userDataPath: () => ipcRenderer.invoke('app:userDataPath'),
  loadCatalog: () => ipcRenderer.invoke('catalog:load'),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
});
