// Electron main process — window + IPC + catalog loader.
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0d0d0d',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('app:platform', () => process.platform);
ipcMain.handle('app:userDataPath', () => app.getPath('userData'));

ipcMain.handle('catalog:load', () => {
  const here = path.dirname(app.getPath('exe'));
  const candidates = [
    path.join(app.getPath('userData'), 'catalog.json'),
    path.join(process.cwd(), 'catalog.json'),
    path.join(here, 'catalog.json'),
    path.join(here, 'resources', 'catalog.json'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        const raw = fs.readFileSync(p, 'utf8');
        return { path: p, data: JSON.parse(raw) };
      } catch (e) {
        return { path: p, error: `parse failed: ${e.message}` };
      }
    }
  }
  return {
    path: null,
    data: { games: [], count: 0 },
    note: 'no catalog.json found',
  };
});

ipcMain.handle('shell:openExternal', (_, url) => shell.openExternal(url));
