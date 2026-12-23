'use strict';
/**
 * main.js — processus principal Electron de Plain OS.
 * Fenêtre plein écran / kiosque, pont IPC vers le rendu, lancement de jeux,
 * catalogue distant, mises à jour et actions d'alimentation.
 */
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, dialog, shell, powerSaveBlocker } = require('electron');

if (process.env.PLAIN_OS_LIVE === '1') {
  process.env.PLAIN_OS_DATA_DIR = process.env.PLAIN_OS_DATA_DIR || '/home/plain/.plain-os';
} else if (!process.env.PLAIN_OS_DATA_DIR) {
  process.env.PLAIN_OS_DATA_DIR = path.join(app.getPath('userData'), 'data');
}
if (process.env.PLAIN_OS_DISABLE_GPU === '1') {
  app.commandLine.appendSwitch('disable-gpu');
}

const store = require('./lib/store');
const launcher = require('./lib/launcher');
const catalog = require('./lib/catalog');
const updater = require('./lib/updater');
const ninogames = require('./lib/ninogames');
// --- ajouts : scraping et installation ---
const scraper = require('./lib/scraper');
const installer = require('./lib/installer');

let mainWindow = null;
let powerBlocker = null;

function logStartupIssue(context, error) {
  const detail = error instanceof Error ? error.stack || error.message : typeof error === 'string' ? error : JSON.stringify(error);
  const line = `[${new Date().toISOString()}] ${context}: ${detail}`;
  try {
    const logDir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, 'startup.log'), `${line}\n`, 'utf8');
  } catch (logError) {
    console.error('Impossible d’écrire le journal de démarrage:', logError);
  }
  console.error(line);
}

function createWindow() {
  const width = 1920;
  const height = 1080;
  mainWindow = new BrowserWindow({
    width, height, backgroundColor: '#000000', show: false, frame: false, kiosk: true, fullscreen: true,
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'renderer', 'assets', 'logo-mark.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.setFullScreen(true);
  });

  const contents = mainWindow.webContents;
  contents.on('preload-error', (_event, preloadPath, error) => { logStartupIssue('Erreur du preload', `${preloadPath}: ${error && error.stack ? error.stack : error}`); });
  contents.on('did-fail-load', (_event, errorCode, errorDescription, url, isMainFrame) => {
    if (isMainFrame && errorCode !== -3) logStartupIssue('Échec de chargement de la fenêtre', `code=${errorCode}; ${errorDescription}; ${url}`);
  });
  contents.on('render-process-gone', (_event, details) => { logStartupIssue('Processus de rendu arrêté', details); });
  contents.on('unresponsive', () => { logStartupIssue('Interface non réactive', 'Le processus de rendu a cessé de répondre.'); });
  contents.on('console-message', (_event, details) => {
    if (details && details.level >= 2) logStartupIssue(`Console du rendu (${details.sourceUrl || 'source inconnue'})`, details.message);
  });

  contents.once('did-finish-load', () => {
    setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const reason = 'Le catalogue reste accessible, mais certaines opérations d’initialisation durent plus de 15 secondes. Consultez startup.log dans le dossier de données de Plain OS si le problème persiste.';
      const safeReason = JSON.stringify(reason);
      contents.executeJavaScript(`(() => {
        const catalog = document.querySelector('#view-catalog');
        const status = document.querySelector('#startup-status');
        const catalogStatus = document.querySelector('#catalog-status');
        if (!catalog || catalog.hidden || !status || status.textContent.trim() || (catalogStatus && catalogStatus.textContent.trim())) return false;
        status.textContent = ${safeReason}; status.hidden = false; return true;
      })()`).then((shown) => {
        if (shown) logStartupIssue('Délai d’initialisation du catalogue dépassé', reason);
      }).catch((error) => logStartupIssue('Impossible d’afficher le diagnostic du catalogue', error));
    }, 15000);
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html')).catch((error) => {
    logStartupIssue('Impossible de charger l’interface', error);
    dialog.showErrorBox('Plain OS — erreur de démarrage', 'L’interface n’a pas pu être chargée. Consultez le journal de démarrage dans le dossier de données de Plain OS.');
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

// ------------------------------------------------------------------ IPC store
ipcMain.handle('store:list', async () => store.listGames());
ipcMain.handle('store:get', async (_e, id) => store.getGame(id));
ipcMain.handle('store:add', async (_e, input) => store.addGame(input));
ipcMain.handle('store:update', async (_e, id, patch) => store.updateGame(id, patch));
ipcMain.handle('store:remove', async (_e, id) => store.removeGame(id));
ipcMain.handle('store:recordPlay', async (_e, id) => store.recordPlay(id));
ipcMain.handle('store:settings', async () => store.getSettings());
ipcMain.handle('store:setSettings', async (_e, patch) => {
  const current = store.getSettings();
  const next = { ...current, ...patch };
  await store.save({ ...store.defaultData(), settings: next, games: (await store.listGames()) });
  return next;
});

// ------------------------------------------------------------------ IPC jeux
ipcMain.handle('app:launch', async (_e, id) => {
  const game = await store.getGame(id);
  if (!game) throw new Error(`Jeu introuvable: ${id}`);
  try {
    if (game.kind === 'windows' && process.platform !== 'win32') {
      throw new Error('Les exécutables Windows ne se lancent que dans la version Windows de Plain OS.');
    }
    const accessMode = ['appimage', 'windows'].includes(game.kind) ? fs.constants.R_OK : fs.constants.X_OK;
    await fs.promises.access(game.path, accessMode);
    const { pid, child, resolved } = launcher.launch(game);
    let launchedAt = null;
    let ended = false;
    let windowHidden = false;
    let playRecorded = Promise.resolve();

    const restoreWindow = () => {
      if (!windowHidden || !mainWindow || mainWindow.isDestroyed()) return;
      windowHidden = false;
      mainWindow.show();
      mainWindow.focus();
    };
    const onExit = () => {
      ended = true;
      restoreWindow();
      if (launchedAt === null) return;
      const seconds = Math.max(0, Math.round((Date.now() - launchedAt) / 1000));
      playRecorded.then(() => store.addPlaytime(id, seconds)).then(() => send('app:gameEnded', id)).catch(() => send('app:gameEnded', id));
    };
    const onError = () => { ended = true; restoreWindow(); };

    child.once('exit', onExit);
    child.once('error', onError);
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    launchedAt = Date.now();
    playRecorded = store.recordPlay(id);
    await playRecorded;
    if (!ended && mainWindow && !mainWindow.isDestroyed()) {
      windowHidden = true;
      mainWindow.hide();
    }
    return { ok: true, pid, extractAndRun: resolved.extractAndRun, appimage: resolved.appimage };
  } catch (err) {
    throw new Error(`Impossible de lancer « ${game.title} » : ${err.message}`);
  }
});

ipcMain.handle('app:pickFile', async (_e, opts = {}) => {
  const requested = opts.kind || 'auto';
  const kind = requested === 'appimage' ? 'appimage' : requested === 'windows' || (requested === 'auto' && process.platform === 'win32') ? 'windows' : 'linux';
  const filters = kind === 'appimage'
    ? [{ name: 'AppImage', extensions: ['AppImage', 'appimage'] }, { name: 'Tous', extensions: ['*'] }]
    : kind === 'windows'
      ? [{ name: 'Applications Windows', extensions: ['exe'] }, { name: 'Tous', extensions: ['*'] }]
      : [{ name: 'Exécutables Linux', extensions: ['*'] }];
  const title = kind === 'appimage' ? 'Choisir un AppImage' : kind === 'windows' ? 'Choisir une application Windows (.exe)' : 'Choisir un programme Linux';
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters, title });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

ipcMain.handle('app:version', async () => app.getVersion());
ipcMain.handle('app:info', async () => ({
  version: app.getVersion(),
  home: require('os').homedir(),
  live: process.env.PLAIN_OS_LIVE === '1',
  platform: process.platform,
}));
ipcMain.handle('shell:openExternal', async (_e, url) => {
  if (typeof url !== 'string' || !/^https?:\/\//.test(url)) throw new Error('URL invalide');
  await shell.openExternal(url);
  return true;
});

// -------------------------------------------------------------- IPC catalogue
ipcMain.handle('catalog:fetch', async (_e, url) => catalog.fetchManifest(String(url)));
ipcMain.handle('catalog:importLocal', async (_e, filePath) => {
  if (typeof filePath !== 'string' || !filePath) throw new Error('Chemin invalide');
  const raw = JSON.parse(await fs.promises.readFile(filePath, 'utf8'));
  const v = catalog.normalizeManifest(raw);
  if (!v.ok) throw new Error(`Manifeste invalide: ${v.errors.join(', ')}`);
  return v.manifest;
});
ipcMain.handle('catalog:install', async (_e, entry, destDir) => {
  if (!entry || typeof entry !== 'object') throw new Error('Entrée de catalogue invalide');
  if (typeof destDir !== 'string' || !destDir) throw new Error('Répertoire de destination invalide');
  return catalog.installFromUrl(entry, destDir);
});

// ----------------------------------------------------------- IPC mises à jour
ipcMain.handle('update:check', async () => {
  const settings = store.getSettings();
  return updater.check(app.getVersion(), settings.updateUrl);
});
ipcMain.handle('update:download', async (_e, url, destDir, sha256) => {
  return updater.downloadUpdate(String(url), String(destDir), { sha256 });
});

// ------------------------------------------------------------- IPC NinoGames
ipcMain.handle('ninogames:check', async () => {
  const settings = store.getSettings();
  return ninogames.fetchRepoVersion(settings.ninogamesRepo);
});

// ------------------------------------------------------------------ IPC power
ipcMain.handle('system:power', async (_e, action) => {
  const { spawn } = require('child_process');
  const run = (cmd, args) => new Promise((resolve) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('exit', (code) => resolve(code === 0));
    child.unref();
  });
  switch (action) {
    case 'poweroff': {
      if (process.platform !== 'linux') throw new Error('L’extinction du PC est disponible uniquement dans Plain OS live.');
      const ok = (await run('systemctl', ['poweroff'])) || (await run('sudo', ['-n', '/usr/local/sbin/plain-os-power', 'poweroff']));
      return { ok };
    }
    case 'reboot': {
      if (process.platform !== 'linux') throw new Error('Le redémarrage du PC est disponible uniquement dans Plain OS live.');
      const ok = (await run('systemctl', ['reboot'])) || (await run('sudo', ['-n', '/usr/local/sbin/plain-os-power', 'reboot']));
      return { ok };
    }
    case 'restart-ui': app.relaunch(); app.exit(0); return { ok: true };
    case 'quit': app.quit(); return { ok: true };
    default: throw new Error(`Action d'alimentation inconnue: ${action}`);
  }
});

// --------------------------------------------------------------------- cycle
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(() => {
    createWindow();
    powerBlocker = powerSaveBlocker.start('prevent-display-sleep');
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}

// ================================================================
// AJOUTS — scraping et installation
// ================================================================
ipcMain.handle('scraper:search', async (_e, { query, source }) => {
  try {
    const games = await scraper.search(query, source);
    return { ok: true, games };
  } catch (err) {
    return { ok: false, error: err.message, games: [] };
  }
});

ipcMain.handle('scraper:page', async (_e, url) => {
  const r = await scraper.fetchPage(url);
  return { ok: r.statusCode === 200, html: r.body };
});

ipcMain.handle('installer:install', async (_e, { pageUrl, html, destDir, gameId }) => {
  try {
    const result = await installer.installGame({ pageUrl, html, destDir, gameId });
    return { ok: true, ...result };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
