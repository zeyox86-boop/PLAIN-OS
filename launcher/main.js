// language: JavaScript (Node 20 — Electron 32), file: launcher/main.js
// Entry Electron. IPC pour catalogue, bibliothèque, téléchargement, extraction, lancement.
const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const catalog = require('./src/main/catalog');
const library = require('./src/main/library');
const downloader = require('./src/main/downloader');
const installer = require('./src/main/installer');
const gameLauncher = require('./src/main/game-launcher');
const hosts = require('./src/main/hosts');

const DATA_DIR = path.join(app.getPath('appData'), 'PLAIN-CONSOLE');
let win = null;
let _catalog = null;

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    backgroundColor: '#0a0c12',
    frame: false,
    titleBarStyle: 'hidden',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => win = null);
}

app.whenReady().then(() => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  library.init(DATA_DIR);
  downloader.init(DATA_DIR, send);
  installer.init(DATA_DIR, send);
  createWindow();
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// ── window controls ─────────────────────────────────────────────────
ipcMain.handle('window:min', () => win.minimize());
ipcMain.handle('window:max', () => win.isMaximized() ? win.unmaximize() : win.maximize());
ipcMain.handle('window:close', () => win.close());

// ── catalog ─────────────────────────────────────────────────────────
ipcMain.handle('catalog:get', async () => {
  if (!_catalog) _catalog = await catalog.load(DATA_DIR);
  return _catalog;
});
ipcMain.handle('catalog:reload', async () => {
  _catalog = await catalog.load(DATA_DIR);
  return _catalog;
});

// ── library ─────────────────────────────────────────────────────────
ipcMain.handle('library:list', () => library.list());
ipcMain.handle('library:remove', (_e, slug) => library.remove(slug));

ipcMain.handle('game:launch', (_e, slug) => {
  const entry = library.get(slug);
  if (!entry) throw new Error('jeu non installé');
  return gameLauncher.launch(entry);
});

ipcMain.handle('game:uninstall', (_e, slug) => library.remove(slug));

ipcMain.handle('game:importFolder', async (_e, slug) => {
  const picked = await dialog.showOpenDialog(win, {
    properties: ['openDirectory'],
    title: 'Choisis le dossier du jeu',
  });
  if (picked.canceled || !picked.filePaths.length) return { ok: false };
  const dir = picked.filePaths[0];
  const exe = gameLauncher.findExecutable(dir);
  if (!exe) return { ok: false, error: 'aucun .exe lancable trouvé dans ce dossier' };
  library.add({ slug, installDir: dir, exe, installedAt: new Date().toISOString() });
  return { ok: true, exe };
});

// ── download / install ──────────────────────────────────────────────
ipcMain.handle('download:start', (_e, payload) => downloader.installGame(payload));
ipcMain.handle('download:list', () => downloader.activeJobs());
ipcMain.handle('download:cancel', (_e, id) => downloader.cancel(id));

ipcMain.handle('hosts:resolve', async (_e, url) => {
  try { return { ok: true, ...(await hosts.resolve(url)) }; }
  catch (err) { return { ok: false, error: String(err.message || err) }; }
});

ipcMain.handle('shell:open', (_e, url) => shell.openExternal(url));
