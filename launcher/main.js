const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const catalogMod = require('./src/main/catalog');
const library = require('./src/main/library');
const hosts = require('./src/main/hosts');
const downloader = require('./src/main/downloader');
const gameLauncher = require('./src/main/game-launcher');
const { AutoScrape } = require('./src/main/autoscrape');

const DATA_DIR = catalogMod.DATA_DIR;
const PROJECT_ROOT = path.resolve(__dirname, '..');

let win = null;
let autoScrape = null;

function createWindow() {
  const w = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1000,
    minHeight: 660,
    frame: false,
    backgroundColor: '#07090c',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  w.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));
  w.once('ready-to-show', () => w.show());
  return w;
}

app.whenReady().then(() => {
  win = createWindow();

  autoScrape = new AutoScrape({
    dataDir: DATA_DIR,
    projectRoot: PROJECT_ROOT,
    log: (m) => console.log('[autoscrape] ' + m),
    onProgress: (p) => {
      if (win && !win.isDestroyed()) win.webContents.send('scrape:progress', p);
    },
    onCatalog: () => {
      if (win && !win.isDestroyed()) win.webContents.send('scrape:catalog');
    },
    onDone: (r) => {
      if (win && !win.isDestroyed()) win.webContents.send('scrape:done', r);
    },
  });

  setTimeout(() => { autoScrape.ensure(); }, 900);
});

app.on('window-all-closed', () => {
  if (autoScrape) autoScrape.stop();
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) win = createWindow();
});

/* ------------------------- IPC ------------------------- */

ipcMain.handle('window:min', () => { if (win) win.minimize(); });
ipcMain.handle('window:max', () => { if (win) win.isMaximized() ? win.unmaximize() : win.maximize(); });
ipcMain.handle('window:close', () => { if (win) win.close(); });

ipcMain.handle('catalog:get', () => catalogMod.load());
ipcMain.handle('catalog:reload', () => catalogMod.load());

ipcMain.handle('library:list', () => library.list());
ipcMain.handle('library:remove', (_e, slug) => library.remove(slug));

ipcMain.handle('game:launch', (_e, slug) => {
  const entry = library.get(slug);
  if (!entry) return { ok: false, error: 'Jeu introuvable dans la bibliotheque' };
  try {
    gameLauncher.launch(entry);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

ipcMain.handle('game:uninstall', async (_e, slug) => {
  const entry = library.get(slug);
  if (!entry) return { ok: false };
  try {
    if (entry.installDir && fs.existsSync(entry.installDir)) {
      fs.rmSync(entry.installDir, { recursive: true, force: true });
    }
  } catch (e) {}
  library.remove(slug);
  return { ok: true };
});

ipcMain.handle('game:importFolder', async () => {
  const res = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths.length) return { ok: false };
  const dir = res.filePaths[0];
  const exe = gameLauncher.findExecutable(dir);
  if (!exe) return { ok: false, error: 'Aucun .exe trouve dans ce dossier' };
  const base = path.basename(dir);
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'imported';
  const entry = { slug, title: base, installDir: dir, exe, installedAt: new Date().toISOString(), sizeBytes: 0 };
  library.add(entry);
  return { ok: true, entry };
});

ipcMain.handle('download:start', (_e, payload) => downloader.installGame(payload));
ipcMain.handle('download:list', () => downloader.activeJobs());
ipcMain.handle('download:cancel', (_e, id) => downloader.cancel(id));
ipcMain.handle('hosts:resolve', (_e, b) => hosts.resolve(b));
ipcMain.handle('shell:open', (_e, url) => shell.openExternal(url));

ipcMain.handle('scrape:state', () => (autoScrape ? autoScrape.state() : { running: false, done: 0, total: 0, count: 0 }));
ipcMain.handle('scrape:force', () => { if (autoScrape) autoScrape.force(); return true; });


/* priority-ipc */
(function registerPriorityIpc() {
  try {
    const electron = require('electron');
    const dl = require('./src/main/downloader');
    const handle = (channel, fn) => {
      try { electron.ipcMain.removeHandler(channel); } catch (_) {}
      electron.ipcMain.handle(channel, (_e, arg) => fn(arg));
    };
    handle('download:pin', (slug) => dl.pin(slug));
    handle('download:unpin', (slug) => dl.unpin(slug));
    console.log('[priority-ipc] handlers enregistres');
  } catch (e) {
    console.error('[priority-ipc]', e && e.message);
  }
})();

/* ---- background install (tray) ---- */
try {
  require('./src/main/background').init();
} catch (err) {
  console.error('[background]', err);
}
