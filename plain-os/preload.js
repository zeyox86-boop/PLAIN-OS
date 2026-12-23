'use strict';
/**
 * preload.js — pont contextBridge exposé au rendu.
 * Aucun accès Node direct dans le rendu (contextIsolation actif).
 */
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('plain', {
  // Bibliothèque / réglages
  listGames: () => invoke('store:list'),
  getGame: (id) => invoke('store:get', id),
  addGame: (input) => invoke('store:add', input),
  updateGame: (id, patch) => invoke('store:update', id, patch),
  removeGame: (id) => invoke('store:remove', id),
  recordPlay: (id) => invoke('store:recordPlay', id),
  getSettings: () => invoke('store:settings'),
  setSettings: (patch) => invoke('store:setSettings', patch),

  // Jeux
  launch: (id) => invoke('app:launch', id),
  onGameEnded: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, id) => callback(id);
    ipcRenderer.on('app:gameEnded', listener);
    return () => ipcRenderer.removeListener('app:gameEnded', listener);
  },
  pickFile: (opts) => invoke('app:pickFile', opts),
  version: () => invoke('app:version'),
  info: () => invoke('app:info'),

  // Catalogue
  fetchCatalog: (url) => invoke('catalog:fetch', url),
  importLocalManifest: (filePath) => invoke('catalog:importLocal', filePath),
  installCatalogEntry: (entry, destDir) => invoke('catalog:install', entry, destDir),

  // Mises à jour
  checkUpdate: () => invoke('update:check'),
  downloadUpdate: (url, destDir, sha256) => invoke('update:download', url, destDir, sha256),

  // NinoGames (suivi de version uniquement)
  checkNinoGames: () => invoke('ninogames:check'),

  // Système
  power: (action) => invoke('system:power', action),
  openExternal: (url) => invoke('shell:openExternal', url),

  // --- ajouts : scraping et installation ---
  searchGames: (query, source) => invoke('scraper:search', { query, source }),
  fetchPageHtml: (url) => invoke('scraper:page', url),
  installGame: (payload) => invoke('installer:install', payload),
});
