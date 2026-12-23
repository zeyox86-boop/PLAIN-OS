import os

ROOT = os.path.dirname(os.path.abspath(__file__))


def write(rel, content):
    p = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(content)
    print("  wrote", rel)


PACKAGE = r'''{
  "name": "plain-console",
  "version": "1.0.0",
  "description": "PLAIN CONSOLE - game launcher",
  "main": "main.js",
  "scripts": {
    "start": "electron .",
    "dev": "electron . --dev"
  },
  "dependencies": {
    "7zip-bin": "^5.2.0"
  },
  "devDependencies": {
    "electron": "32.2.0"
  }
}
'''

GITIGNORE = r'''node_modules/
dist/
*.exe
*.zip
.DS_Store
'''

MAIN = r'''const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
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
'''

PRELOAD = r'''const { contextBridge, ipcRenderer } = require('electron');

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
'''

CATALOG = r'''const fs = require('fs');
const path = require('path');
const os = require('os');

const DATA_DIR = path.join(process.env.APPDATA || os.homedir(), 'PLAIN-CONSOLE');
const DATA_CATALOG = path.join(DATA_DIR, 'catalog.json');
const REPO_CATALOG = path.resolve(__dirname, '..', '..', '..', 'catalog', 'catalog.json');
const DATA_URI = 'file:///' + DATA_DIR.replace(/\\/g, '/');

function normStr(v, def) {
  return (typeof v === 'string' && v.trim()) ? v.trim() : def;
}

function normalize(g, i) {
  const coverLocal = normStr(g.cover_local, '');
  return {
    id: normStr(g.slug, 'game-' + i),
    slug: normStr(g.slug, 'game-' + i),
    title: normStr(g.title, 'Sans titre'),
    url: normStr(g.url, ''),
    source: normStr(g.source, ''),
    cover: normStr(g.cover, ''),
    cover_local: coverLocal,
    cover_local_url: coverLocal ? DATA_URI + '/' + coverLocal.replace(/\\/g, '/') : '',
    screenshots: Array.isArray(g.screenshots) ? g.screenshots.filter(Boolean) : [],
    trailer: normStr(g.trailer, ''),
    description: normStr(g.description, ''),
    details: (g.details && typeof g.details === 'object') ? g.details : {},
    requirements: (g.requirements && typeof g.requirements === 'object') ? g.requirements : { minimum: {}, recommended: {} },
    size: normStr(g.size, ''),
    sizes: Array.isArray(g.sizes) ? g.sizes : [],
    downloads: Array.isArray(g.downloads) ? g.downloads : [],
  };
}

function load() {
  let file = null;
  try {
    if (fs.existsSync(DATA_CATALOG)) file = DATA_CATALOG;
    else if (fs.existsSync(REPO_CATALOG)) file = REPO_CATALOG;
  } catch (e) {}
  if (!file) return { scraped_at: null, count: 0, games: [], path: '' };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const games = (raw.games || []).map(normalize);
    return { scraped_at: raw.scraped_at || null, count: games.length, games, path: file };
  } catch (e) {
    return { scraped_at: null, count: 0, games: [], path: file, error: String(e) };
  }
}

module.exports = { load, normalize, DATA_DIR, DATA_CATALOG, REPO_CATALOG };
'''

LIBRARY = r'''const fs = require('fs');
const path = require('path');
const os = require('os');

const DATA_DIR = path.join(process.env.APPDATA || os.homedir(), 'PLAIN-CONSOLE');
const FILE = path.join(DATA_DIR, 'library.json');

function read() {
  try {
    if (!fs.existsSync(FILE)) return [];
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(j) ? j : (j.entries || []);
  } catch (e) { return []; }
}

function write(entries) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(entries, null, 2), 'utf8');
  } catch (e) {}
}

function list() { return read(); }
function get(slug) { return read().find((e) => e.slug === slug) || null; }
function add(entry) {
  const entries = read().filter((e) => e.slug !== entry.slug);
  entries.push(entry);
  write(entries);
  return entry;
}
function remove(slug) {
  write(read().filter((e) => e.slug !== slug));
  return true;
}

module.exports = { list, get, add, remove, FILE, DATA_DIR };
'''

HOSTS = r'''const fsp = require('fs');

async function jget(url, headers) {
  const r = await fetch(url, { headers: Object.assign({ 'User-Agent': 'Mozilla/5.0' }, headers || {}) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

async function pixeldrain(url) {
  const m = url.match(/pixeldrain\.com\/(?:u|api\/file)\/([A-Za-z0-9]+)/);
  if (!m) throw new Error('ID pixeldrain introuvable');
  const id = m[1];
  let info = {};
  try { info = await jget('https://pixeldrain.com/api/file/' + id + '/info'); } catch (e) {}
  return {
    url: 'https://pixeldrain.com/api/file/' + id + '?download=1',
    name: (info && info.name) ? info.name : (id + '.bin'),
    size: (info && info.size) || 0,
  };
}

async function gofile(url) {
  const m = url.match(/gofile\.io\/d\/([A-Za-z0-9]+)/);
  if (!m) throw new Error('lien gofile invalide');
  const id = m[1];
  const r = await fetch('https://api.gofile.io/contents/' + id + '?wt=4fd6sg89d7s6', {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  const j = await r.json();
  if (!j || j.status !== 'ok' || !j.data) throw new Error('gofile: ' + (j && j.status));
  const children = j.data.children || {};
  const files = Object.values(children).filter((c) => c.type === 'file');
  if (!files.length) throw new Error('gofile: aucun fichier');
  files.sort((a, b) => (b.size || 0) - (a.size || 0));
  const f = files[0];
  return { url: f.link, name: f.name || 'file', size: f.size || 0 };
}

async function dropbox(url) {
  const u = new URL(url);
  u.searchParams.set('dl', '1');
  return { url: u.toString(), name: decodeURIComponent((u.pathname.split('/').pop() || 'file')) };
}

async function resolve(download) {
  const url = (download && download.url) || '';
  const host = ((download && download.host) || '').toLowerCase();
  if (!url) throw new Error('URL manquante');
  if (host === 'pixeldrain' || /pixeldrain\./i.test(url)) return pixeldrain(url);
  if (host === 'gofile' || /gofile\.io/i.test(url)) return gofile(url);
  if (host === 'dropbox' || /dropbox\./i.test(url)) return dropbox(url);
  if (/\.(rar|zip|7z)(\?|$)/i.test(url)) return { url, name: '' };
  throw new Error('Hebergeur non pris en charge : ' + (host || 'inconnu'));
}

module.exports = { resolve, pixeldrain, gofile, dropbox };
'''

INSTALLER = r'''const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const sevenZip = require('7zip-bin');

function kindOf(file) {
  const buf = Buffer.alloc(8);
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    fs.readSync(fd, buf, 0, 8, 0);
  } catch (e) {
    return 'unknown';
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch (e) {}
  }
  if (buf.slice(0, 4).toString('latin1') === 'Rar!') return 'rar';
  if (buf[0] === 0x37 && buf[1] === 0x7A && buf[2] === 0xBC && buf[3] === 0xAF) return '7z';
  if (buf[0] === 0x50 && buf[1] === 0x4B) return 'zip';
  return 'unknown';
}

function extract(archive, dest) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(dest, { recursive: true });
    const bin = sevenZip.path7za;
    const args = ['x', archive, '-o' + dest, '-y', '-bso0', '-bsp0'];
    const p = spawn(bin, args, { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve(true);
      else reject(new Error('7za exit ' + code + ' ' + err.slice(0, 200)));
    });
  });
}

module.exports = { kindOf, extract };
'''

GAMELAUNCHER = r'''const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const SKIP = /(unins|vcredist|dxsetup|redist|crash|dsetup|directx|dotnet|physx|setup|installer|easyanti|battleye)/i;
const SKIP_DIR = /^(redist|_commonredist|directx|vcredist|support|installer)$/i;

function walk(dir, depth, out) {
  if (depth < 0) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIR.test(e.name)) continue;
      walk(p, depth - 1, out);
    } else if (e.isFile() && /\.exe$/i.test(e.name) && !SKIP.test(e.name)) {
      let size = 0;
      try { size = fs.statSync(p).size; } catch (_) {}
      out.push({ path: p, size });
    }
  }
}

function findExecutable(dir) {
  if (!dir || !fs.existsSync(dir)) return '';
  const found = [];
  walk(dir, 3, found);
  if (!found.length) return '';
  found.sort((a, b) => b.size - a.size);
  return found[0].path;
}

function launch(entry) {
  const exe = entry.exe || findExecutable(entry.installDir);
  if (!exe || !fs.existsSync(exe)) throw new Error('executable introuvable');
  const child = spawn(exe, [], { cwd: path.dirname(exe), detached: true, stdio: 'ignore' });
  child.unref();
  return true;
}

module.exports = { findExecutable, launch };
'''

DOWNLOADER = r'''const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const http = require('http');
const { BrowserWindow } = require('electron');

const hosts = require('./hosts');
const installer = require('./installer');
const gameLauncher = require('./game-launcher');
const library = require('./library');

const JOBS = new Map();
let seq = 0;

function send(payload) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('download:event', payload);
  }
}

function snapshot(job) {
  return Object.assign({}, job);
}

function downloadTo(url, dest, onProgress, redirects) {
  if (redirects === undefined) redirects = 5;
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return downloadTo(next, dest, onProgress, redirects - 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('HTTP ' + res.statusCode));
      }
      const total = parseInt(res.headers['content-length'] || '0', 10);
      let got = 0;
      const out = fs.createWriteStream(dest);
      res.on('data', (c) => {
        got += c.length;
        if (total) onProgress(Math.round((got / total) * 100));
      });
      res.on('error', reject);
      out.on('error', reject);
      out.on('finish', () => out.close(resolve));
      res.pipe(out);
    });
    req.on('error', reject);
  });
}

async function run(job) {
  job.status = 'resolving';
  send({ event: 'update', job: snapshot(job) });

  const resolved = await hosts.resolve({ url: job.url, host: job.host });
  const tmp = path.join(os.tmpdir(), 'plain-console', job.slug);
  fs.mkdirSync(tmp, { recursive: true });
  const name = resolved.name || (job.slug + '.bin');
  const file = path.join(tmp, name);

  job.status = 'downloading';
  send({ event: 'update', job: snapshot(job) });
  await downloadTo(resolved.url, file, (p) => {
    job.progress = p;
    send({ event: 'update', job: snapshot(job) });
  });

  job.status = 'extracting';
  send({ event: 'update', job: snapshot(job) });
  const dest = path.join(os.homedir(), 'Games', 'PLAIN', job.slug);
  const kind = installer.kindOf(file);
  if (kind === 'unknown') throw new Error('format inconnu: ' + path.basename(file));
  await installer.extract(file, dest);

  job.status = 'finishing';
  send({ event: 'update', job: snapshot(job) });
  const exe = gameLauncher.findExecutable(dest);
  library.add({
    slug: job.slug,
    title: job.title,
    installDir: dest,
    exe,
    installedAt: new Date().toISOString(),
    sizeBytes: 0,
  });

  job.status = 'done';
  job.progress = 100;
  job.dir = dest;
  send({ event: 'done', job: snapshot(job) });
  JOBS.delete(job.id);
}

function installGame(payload) {
  const id = ++seq;
  const job = {
    id,
    slug: payload.slug || 'game-' + id,
    title: payload.title || 'Jeu',
    host: payload.host || '',
    url: payload.url || '',
    status: 'pending',
    progress: 0,
    error: '',
    dir: '',
  };
  JOBS.set(id, job);
  send({ event: 'created', job: snapshot(job) });
  run(job).catch((e) => {
    job.status = 'error';
    job.error = String((e && e.message) || e);
    send({ event: 'error', job: snapshot(job) });
    JOBS.delete(job.id);
  });
  return snapshot(job);
}

function cancel(id) {
  const job = JOBS.get(id);
  if (job) {
    job.status = 'canceled';
    send({ event: 'update', job: snapshot(job) });
    JOBS.delete(id);
  }
  return true;
}

function activeJobs() {
  return Array.from(JOBS.values()).map(snapshot);
}

module.exports = { installGame, cancel, activeJobs };
'''

AUTOSCRAPE = r'''const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const DEFAULT_TARGET = 2800;

class AutoScrape {
  constructor(opts) {
    this.dataDir = opts.dataDir;
    this.projectRoot = opts.projectRoot;
    this.target = path.join(this.dataDir, 'catalog.json');
    this.targetCount = opts.targetCount || DEFAULT_TARGET;
    this.onProgress = opts.onProgress || (() => {});
    this.onCatalog = opts.onCatalog || (() => {});
    this.onDone = opts.onDone || (() => {});
    this.log = opts.log || (() => {});
    this.proc = null;
    this.running = false;
    this.done = 0;
    this.total = this.targetCount;
    this.lastError = null;
    this._lastEmit = 0;
  }

  count() {
    try {
      const j = JSON.parse(fs.readFileSync(this.target, 'utf8'));
      return (j.games || []).length;
    } catch (e) { return 0; }
  }

  state() {
    return {
      running: this.running,
      done: this.done,
      total: this.total,
      count: this.count(),
      error: this.lastError,
    };
  }

  ensure() {
    if (this.running) return;
    if (this.count() >= Math.floor(this.targetCount * 0.95)) return;
    this.run();
  }

  force() { if (!this.running) this.run(); }

  run() {
    const script = path.join(this.projectRoot, 'scripts', 'scrape_catalog.py');
    if (!fs.existsSync(script)) {
      this.lastError = 'scripts/scrape_catalog.py introuvable';
      this.onDone({ ok: false, error: this.lastError });
      return;
    }
    const args = [
      script,
      '--max-games', String(this.targetCount),
      '--pages', '400',
      '--workers', '8',
      '--rate', '12',
      '--resume',
      '--out', this.target,
    ];
    this.running = true;
    this.done = this.count();
    this.total = this.targetCount;
    this.lastError = null;
    this.log('spawn python ' + args.join(' '));
    try {
      this.proc = spawn('python', args, { cwd: this.projectRoot, windowsHide: true });
    } catch (e) {
      this.running = false;
      this.lastError = String(e);
      this.onDone({ ok: false, error: this.lastError });
      return;
    }
    let buf = '';
    const handleLine = (line) => {
      const t = line.trim();
      if (!t) return;
      if (t.startsWith('PROGRESS ')) {
        const m = t.match(/^PROGRESS (\d+)\s*\/\s*(\d+)/);
        if (m) {
          this.done = parseInt(m[1], 10);
          this.total = parseInt(m[2], 10) || this.total;
          const now = Date.now();
          if (now - this._lastEmit > 250) {
            this._lastEmit = now;
            this.onProgress({ done: this.done, total: this.total, count: this.count() });
          }
        }
      } else if (t.startsWith('WROTE ')) {
        this.onCatalog();
      } else {
        this.log(t);
      }
    };
    this.proc.stdout.on('data', (c) => {
      buf += c.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        handleLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    });
    this.proc.stderr.on('data', (c) => this.log('[err] ' + c.toString().trim()));
    this.proc.on('error', (e) => {
      this.running = false;
      this.lastError = 'python introuvable: ' + e.code;
      this.onDone({ ok: false, error: this.lastError });
    });
    this.proc.on('exit', (code) => {
      this.running = false;
      this.proc = null;
      if (code === 0) {
        this.done = this.count();
        this.onCatalog();
        this.onDone({ ok: true, count: this.count() });
      } else {
        this.lastError = 'scraper exit ' + code;
        this.onDone({ ok: false, code, error: this.lastError });
      }
    });
  }

  stop() {
    if (this.proc) { try { this.proc.kill(); } catch (e) {} }
  }
}

module.exports = { AutoScrape };
'''

INDEX = r'''<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'self' 'unsafe-inline' data: https:; img-src * data: blob:; media-src *">
<title>PLAIN CONSOLE</title>
<link rel="stylesheet" href="style.css">
</head>
<body>

<div class="app">
  <header class="titlebar">
    <div class="tb-left">
      <button id="nav-back" class="icon-btn" title="Retour">&#8249;</button>
      <button id="nav-fwd" class="icon-btn" title="Avancer">&#8250;</button>
    </div>
    <div class="tb-search">
      <input id="search" type="text" placeholder="Rechercher parmi les jeux" autocomplete="off" spellcheck="false">
      <span class="kbd">Ctrl K</span>
    </div>
    <div class="tb-right">
      <button id="win-min" class="icon-btn" title="Reduire">&#9472;</button>
      <button id="win-max" class="icon-btn" title="Agrandir">&#9723;</button>
      <button id="win-close" class="icon-btn danger" title="Fermer">&#10005;</button>
    </div>
  </header>

  <aside class="sidebar">
    <div class="brand"><span class="brand-mark">&#9670;</span> PLAIN CONSOLE</div>
    <nav class="nav">
      <button class="nav-item active" data-view="home"><span class="ni-ico">&#9635;</span> Accueil</button>
      <button class="nav-item" data-view="browse"><span class="ni-ico">&#9776;</span> Parcourir</button>
      <button class="nav-item" data-view="library"><span class="ni-ico">&#9636;</span> Bibliotheque</button>
      <button class="nav-item" data-view="downloads"><span class="ni-ico">&#8681;</span> Telechargements</button>
    </nav>
    <div class="side-foot">
      <div class="side-title">INSTALLES <span id="installed-count">0</span></div>
      <div id="installed-list" class="installed-list"></div>
    </div>
  </aside>

  <main class="content" id="content">
    <section id="view-home" class="view"></section>
    <section id="view-browse" class="view hidden"></section>
    <section id="view-library" class="view hidden"></section>
    <section id="view-downloads" class="view hidden"></section>
    <section id="view-detail" class="view hidden"></section>
  </main>
</div>

<div id="toast" class="toast hidden"></div>

<div id="boot" class="boot hidden">
  <div class="boot-card">
    <div class="boot-brand">&#9670; PLAIN CONSOLE</div>
    <h1 id="boot-title">Preparation du catalogue</h1>
    <p id="boot-sub">Recuperation des jeux SteamRIP + AnkerGames</p>
    <div class="boot-bar"><div id="boot-fill" class="boot-fill"></div></div>
    <div class="boot-meta">
      <span id="boot-count">0 / 2800 jeux</span>
      <span id="boot-eta">&mdash;</span>
    </div>
  </div>
</div>

<script src="app.js"></script>
</body>
</html>
'''

STYLE = r''':root {
  --bg: #07090c;
  --panel: #0d1117;
  --panel-2: #121821;
  --line: #1c2530;
  --text: #e6edf3;
  --muted: #7d8590;
  --accent: #22d3ee;
  --accent-2: #0ea5b7;
  --danger: #ef4444;
  --radius: 10px;
}

* { box-sizing: border-box; margin: 0; padding: 0; }

html, body {
  height: 100%;
  background: var(--bg);
  color: var(--text);
  font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
  font-size: 14px;
  overflow: hidden;
  user-select: none;
}

button { font-family: inherit; color: inherit; background: none; border: none; cursor: pointer; }
input { font-family: inherit; }

.app {
  display: grid;
  grid-template-columns: 216px 1fr;
  grid-template-rows: 44px 1fr;
  height: 100vh;
}

/* ---------- titlebar ---------- */
.titlebar {
  grid-column: 1 / 3;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px 0 0;
  background: #05070a;
  border-bottom: 1px solid var(--line);
  -webkit-app-region: drag;
}

.tb-left, .tb-right { display: flex; align-items: center; gap: 2px; -webkit-app-region: no-drag; }

.tb-search { display: flex; align-items: center; -webkit-app-region: no-drag; }

.tb-search input {
  width: 420px;
  height: 28px;
  padding: 0 12px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 8px;
  color: var(--text);
  outline: none;
}
.tb-search input:focus { border-color: var(--accent-2); }

.kbd {
  margin-left: -42px;
  font-size: 11px;
  color: var(--muted);
  background: var(--panel-2);
  padding: 2px 6px;
  border-radius: 4px;
  pointer-events: none;
}

.icon-btn {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: 6px;
  color: var(--muted);
  font-size: 14px;
}
.icon-btn:hover { background: var(--panel-2); color: var(--text); }
.icon-btn.danger:hover { background: var(--danger); color: #fff; }

/* ---------- sidebar ---------- */
.sidebar {
  background: #05070a;
  border-right: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  padding: 14px 0 0;
  overflow: hidden;
}

.brand {
  padding: 0 16px 16px;
  font-weight: 800;
  font-size: 13px;
  letter-spacing: 0.5px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.brand-mark { color: var(--accent); font-size: 14px; }

.nav { display: flex; flex-direction: column; padding: 0 10px; gap: 2px; }

.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 36px;
  padding: 0 12px;
  border-radius: 8px;
  color: var(--muted);
  font-size: 13.5px;
  text-align: left;
  transition: background .12s, color .12s;
}
.nav-item:hover { background: var(--panel); color: var(--text); }
.nav-item.active { background: var(--accent); color: #04232a; font-weight: 700; }
.ni-ico { width: 16px; text-align: center; opacity: .9; }

.side-foot {
  margin-top: auto;
  padding: 14px 16px;
  border-top: 1px solid var(--line);
  max-height: 40vh;
  overflow-y: auto;
}
.side-title { font-size: 11px; letter-spacing: .8px; color: var(--muted); margin-bottom: 8px; }
.installed-list { display: flex; flex-direction: column; gap: 4px; }
.installed-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 6px;
  border-radius: 6px;
  font-size: 12.5px;
  color: var(--muted);
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.installed-item:hover { background: var(--panel); color: var(--text); }

/* ---------- content ---------- */
.content { overflow-y: auto; background: var(--bg); }
.view { display: block; padding: 0 0 60px; }
.hidden { display: none !important; }

.page-head { padding: 26px 34px 14px; display: flex; align-items: center; gap: 18px; flex-wrap: wrap; }
.page-head h1 { font-size: 24px; font-weight: 700; }

.chips { display: flex; gap: 8px; }
.chip {
  padding: 5px 14px;
  border-radius: 999px;
  background: var(--panel);
  border: 1px solid var(--line);
  color: var(--muted);
  font-size: 12.5px;
}
.chip:hover { color: var(--text); }
.chip.active { background: var(--accent); color: #04232a; border-color: transparent; font-weight: 700; }

/* ---------- grid ---------- */
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 16px;
  padding: 10px 34px 24px;
}
.grid-more { padding: 0 34px 40px; }
.btn {
  padding: 9px 18px;
  border-radius: 8px;
  background: var(--accent);
  color: #04232a;
  font-weight: 700;
  font-size: 13px;
}
.btn:hover { background: #38bdf8; }
.btn.ghost { background: var(--panel); color: var(--text); border: 1px solid var(--line); }
.btn.ghost:hover { border-color: var(--accent-2); }
.grid-end { color: var(--muted); font-size: 12.5px; }

.card {
  border-radius: var(--radius);
  overflow: hidden;
  background: var(--panel);
  border: 1px solid var(--line);
  cursor: pointer;
  transition: transform .12s, border-color .12s;
}
.card:hover { transform: translateY(-2px); border-color: var(--accent-2); }
.card-cover { aspect-ratio: 16 / 10; background: var(--panel-2); overflow: hidden; }
.card-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.card-body { padding: 9px 10px 11px; }
.card-body h3 { font-size: 13px; font-weight: 600; line-height: 1.25; height: 32px; overflow: hidden; }
.card-meta { display: flex; justify-content: space-between; margin-top: 6px; font-size: 11px; color: var(--muted); }

/* ---------- rows (home) ---------- */
.hero {
  position: relative;
  height: 320px;
  margin-bottom: 6px;
  display: flex;
  align-items: flex-end;
  padding: 0 34px 30px;
  background-size: cover;
  background-position: center 30%;
}
.hero::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(7,9,12,0.15) 0%, rgba(7,9,12,0.85) 75%, var(--bg) 100%);
}
.hero-inner { position: relative; z-index: 2; max-width: 640px; }
.hero-inner h1 { font-size: 34px; font-weight: 800; margin-bottom: 8px; }
.hero-inner p { color: #cbd5e1; font-size: 13px; line-height: 1.5; max-height: 60px; overflow: hidden; }
.hero-actions { margin-top: 14px; display: flex; gap: 10px; }

.row-block { padding: 8px 34px 4px; }
.row-block h2 { font-size: 17px; margin: 16px 0 12px; font-weight: 700; }
.row { display: flex; gap: 14px; overflow-x: auto; padding-bottom: 10px; }
.row .card { flex: 0 0 190px; }
.row::-webkit-scrollbar { height: 6px; }
.row::-webkit-scrollbar-thumb { background: #1e2935; border-radius: 3px; }

/* ---------- detail ---------- */
.detail-backdrop {
  height: 320px;
  background-size: cover;
  background-position: center;
  position: relative;
}
.detail-backdrop::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(7,9,12,0.2) 0%, rgba(7,9,12,0.9) 80%, var(--bg) 100%);
}
.detail-head {
  display: flex;
  gap: 24px;
  padding: 0 34px;
  margin-top: -120px;
  position: relative;
  z-index: 2;
}
.detail-cover {
  width: 220px;
  aspect-ratio: 16 / 10;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--line);
  background: var(--panel-2);
  flex: 0 0 auto;
}
.detail-cover img { width: 100%; height: 100%; object-fit: cover; }
.detail-info { flex: 1; padding-top: 70px; }
.detail-info h1 { font-size: 30px; font-weight: 800; }
.detail-sub { color: var(--muted); font-size: 13px; margin-top: 6px; display: flex; gap: 14px; flex-wrap: wrap; }
.detail-actions { margin-top: 14px; display: flex; gap: 10px; flex-wrap: wrap; }

.tabs { display: flex; gap: 6px; padding: 26px 34px 0; border-bottom: 1px solid var(--line); }
.tab {
  padding: 9px 6px;
  margin-right: 18px;
  color: var(--muted);
  font-size: 13.5px;
  border-bottom: 2px solid transparent;
}
.tab:hover { color: var(--text); }
.tab.active { color: var(--accent); border-bottom-color: var(--accent); font-weight: 700; }

.tab-body { padding: 22px 34px; max-width: 980px; }
.tab-body p { color: #cbd5e1; line-height: 1.65; font-size: 13.5px; }
.tab-body h3 { font-size: 14px; margin: 22px 0 10px; color: var(--muted); letter-spacing: .5px; text-transform: uppercase; }

.dl-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 11px 14px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 8px;
  margin-bottom: 8px;
}
.dl-host { font-weight: 600; font-size: 13px; }
.dl-label { color: var(--muted); font-size: 12px; margin-top: 2px; }

.spec-grid { display: grid; grid-template-columns: 170px 1fr; gap: 8px 18px; font-size: 13px; }
.spec-grid .k { color: var(--muted); }
.shots { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
.shots img { width: 100%; border-radius: 8px; border: 1px solid var(--line); }

/* ---------- downloads view ---------- */
.dl-item {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 14px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 10px;
  margin-bottom: 10px;
}
.dl-item .grow { flex: 1; }
.dl-item h4 { font-size: 14px; margin-bottom: 6px; }
.bar { height: 6px; background: var(--panel-2); border-radius: 3px; overflow: hidden; }
.bar > div { height: 100%; background: var(--accent); transition: width .2s; }
.dl-status { font-size: 12px; color: var(--muted); margin-top: 5px; }

/* ---------- empty ---------- */
.empty { padding: 70px 34px; text-align: center; color: var(--muted); }
.empty h2 { font-size: 20px; color: var(--text); margin-bottom: 10px; }

/* ---------- toast ---------- */
.toast {
  position: fixed;
  bottom: 22px;
  left: 50%;
  transform: translateX(-50%);
  background: var(--panel-2);
  border: 1px solid var(--line);
  color: var(--text);
  padding: 10px 18px;
  border-radius: 10px;
  font-size: 13px;
  z-index: 999;
  box-shadow: 0 8px 30px rgba(0,0,0,.5);
}

/* ---------- boot overlay ---------- */
.boot {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: grid;
  place-items: center;
  background: radial-gradient(900px 500px at 50% 40%, #0d1b26 0%, #05070a 70%);
}
.boot-card { width: 520px; text-align: center; }
.boot-brand { color: var(--accent); font-weight: 800; font-size: 13px; letter-spacing: 1px; margin-bottom: 20px; }
.boot-card h1 { font-size: 22px; font-weight: 700; margin-bottom: 8px; }
.boot-card p { color: var(--muted); font-size: 13px; margin-bottom: 26px; }
.boot-bar { height: 6px; background: var(--panel-2); border-radius: 3px; overflow: hidden; }
.boot-fill { height: 100%; width: 0%; background: linear-gradient(90deg, var(--accent-2), var(--accent)); transition: width .3s; }
.boot-meta { display: flex; justify-content: space-between; margin-top: 10px; font-size: 12px; color: var(--muted); }

/* ---------- scrollbar ---------- */
.content::-webkit-scrollbar, .installed-list::-webkit-scrollbar { width: 8px; }
.content::-webkit-scrollbar-thumb, .installed-list::-webkit-scrollbar-thumb { background: #1e2935; border-radius: 4px; }
'''

APP = r'''const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const state = {
  catalog: { count: 0, games: [], scraped_at: null },
  library: [],
  downloads: [],
  view: 'home',
  detail: null,
  detailTab: 'apercu',
  query: '',
  source: 'all',
  gridShown: 0,
  bootVisible: false,
  boot: { done: 0, total: 0, startedAt: 0 },
};

/* ---------------- helpers ---------------- */

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function coverOf(g) {
  return g.cover_local_url || g.cover || '';
}

function toast(msg, ms) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), ms || 2600);
}

function fmtSize(s) {
  return s || '';
}

/* ---------------- data ---------------- */

async function loadCatalog() {
  try {
    const c = await window.plain.catalog.get();
    state.catalog = { count: c.count || 0, games: c.games || [], scraped_at: c.scraped_at || null };
  } catch (e) {
    state.catalog = { count: 0, games: [], scraped_at: null };
  }
}

async function loadLibrary() {
  try { state.library = await window.plain.library.list() || []; }
  catch (e) { state.library = []; }
}

async function reloadAll() {
  await loadCatalog();
  await loadLibrary();
  renderInstalledSidebar();
  renderCurrentView();
}

/* ---------------- chrome ---------------- */

function bindChrome() {
  $('#win-min').addEventListener('click', () => window.plain.window.min());
  $('#win-max').addEventListener('click', () => window.plain.window.max());
  $('#win-close').addEventListener('click', () => window.plain.window.close());

  $$('.nav-item').forEach((b) => {
    b.addEventListener('click', () => {
      state.view = b.dataset.view;
      state.detail = null;
      syncNav();
      renderCurrentView();
    });
  });

  const search = $('#search');
  let deb;
  search.addEventListener('input', () => {
    clearTimeout(deb);
    deb = setTimeout(() => {
      state.query = search.value;
      if (state.view !== 'browse' && state.view !== 'detail') {
        state.view = 'browse';
        syncNav();
      }
      renderCurrentView();
    }, 180);
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      search.focus();
      search.select();
    }
    if (e.key === 'Escape') {
      if (state.view === 'detail') { goBackOrHome(); }
    }
  });

  $('#nav-back').addEventListener('click', () => goBackOrHome());
}

function syncNav() {
  $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));
}

function goBackOrHome() {
  state.detail = null;
  state.view = 'home';
  syncNav();
  renderCurrentView();
}

/* ---------------- scrape / boot ---------------- */

function bindScrape() {
  window.plain.scrape.onProgress((p) => {
    state.boot.done = p.done;
    state.boot.total = p.total || 2800;
    if (!state.boot.startedAt) state.boot.startedAt = Date.now();
    if (!state.bootVisible) showBoot();
    updateBoot();
  });

  window.plain.scrape.onCatalog(async () => {
    await loadCatalog();
    renderInstalledSidebar();
    renderCurrentView();
  });

  window.plain.scrape.onDone(async (r) => {
    await reloadAll();
    hideBoot();
    if (r && r.ok) toast('Catalogue prêt : ' + state.catalog.count + ' jeux');
    else if (r && r.error) toast('Catalogue incomplet : ' + r.error, 6000);
  });
}

function showBoot() {
  state.bootVisible = true;
  $('#boot').classList.remove('hidden');
  updateBoot();
}

function hideBoot() {
  state.bootVisible = false;
  $('#boot').classList.add('hidden');
}

function updateBoot() {
  const { done, total } = state.boot;
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  $('#boot-fill').style.width = pct + '%';
  $('#boot-count').textContent = done + ' / ' + total + ' jeux';
  if (state.boot.startedAt && done > 0) {
    const elapsed = (Date.now() - state.boot.startedAt) / 1000;
    const rate = done / Math.max(elapsed, 1);
    const left = Math.max(0, total - done) / Math.max(rate, 0.01);
    const mins = Math.floor(left / 60);
    const secs = Math.round(left % 60);
    $('#boot-eta').textContent = left > 5 ? ('~' + mins + ' min ' + secs + ' s') : 'presque fini';
  } else {
    $('#boot-eta').textContent = '';
  }
}

/* ---------------- sidebar installed ---------------- */

function renderInstalledSidebar() {
  const list = state.library || [];
  $('#installed-count').textContent = String(list.length);
  const root = $('#installed-list');
  root.innerHTML = '';
  for (const it of list.slice(0, 30)) {
    const el = document.createElement('div');
    el.className = 'installed-item';
    el.textContent = it.title || it.slug;
    el.title = it.title || it.slug;
    el.addEventListener('click', async () => {
      const r = await window.plain.game.launch(it.slug);
      if (r && r.ok === false) toast(r.error || 'Lancement impossible');
      else toast('Lancement de ' + (it.title || it.slug) + '...');
    });
    root.appendChild(el);
  }
}

/* ---------------- views ---------------- */

function renderCurrentView() {
  ['home', 'browse', 'library', 'downloads', 'detail'].forEach((v) => {
    const el = $('#view-' + v);
    if (el) el.classList.toggle('hidden', state.view !== v);
  });
  if (state.view === 'home') renderHome();
  else if (state.view === 'browse') renderBrowse();
  else if (state.view === 'library') renderLibrary();
  else if (state.view === 'downloads') renderDownloads();
  else if (state.view === 'detail') renderDetail();
}

function emptyHtml(title, sub) {
  return '<div class="empty"><h2>' + esc(title) + '</h2><p>' + esc(sub || '') + '</p></div>';
}

function cardEl(g) {
  const el = document.createElement('article');
  el.className = 'card';
  el.innerHTML =
    '<div class="card-cover"><img loading="lazy" src="' + esc(coverOf(g)) + '" alt=""></div>' +
    '<div class="card-body">' +
      '<h3>' + esc(g.title) + '</h3>' +
      '<div class="card-meta"><span>' + esc(g.source || '') + '</span><span>' + esc(fmtSize(g.size)) + '</span></div>' +
    '</div>';
  el.addEventListener('click', () => openDetail(g.slug));
  return el;
}

function filteredGames() {
  const q = state.query.trim().toLowerCase();
  let list = state.catalog.games || [];
  if (state.source !== 'all') list = list.filter((g) => g.source === state.source);
  if (q) list = list.filter((g) => (g.title || '').toLowerCase().includes(q));
  return list;
}

function renderHome() {
  const root = $('#view-home');
  const games = state.catalog.games || [];
  if (!games.length) {
    root.innerHTML = emptyHtml('Catalogue en cours de chargement', 'Le launcher récupère les jeux automatiquement au démarrage.');
    return;
  }
  const top = games.slice().sort((a, b) => (b.downloads ? b.downloads.length : 0) - (a.downloads ? a.downloads.length : 0)).slice(0, 12);
  const recent = games.slice(0, 20);
  const sample = games.slice().sort(() => Math.random() - 0.5).slice(0, 20);

  root.innerHTML =
    '<section class="hero" id="hero"></section>' +
    '<div class="row-block"><h2>Populaires</h2><div class="row" id="row-pop"></div></div>' +
    '<div class="row-block"><h2>Récents</h2><div class="row" id="row-new"></div></div>' +
    '<div class="row-block"><h2>Découvrir</h2><div class="row" id="row-dic"></div></div>';

  const heroGame = top[0] || games[0];
  const hero = $('#hero');
  hero.style.backgroundImage = 'url("' + coverOf(heroGame) + '")';
  hero.innerHTML =
    '<div class="hero-inner">' +
      '<h1>' + esc(heroGame.title) + '</h1>' +
      '<p>' + esc((heroGame.description || '').slice(0, 220)) + '</p>' +
      '<div class="hero-actions">' +
        '<button class="btn" id="hero-open">Voir la fiche</button>' +
      '</div>' +
    '</div>';
  $('#hero-open').addEventListener('click', () => openDetail(heroGame.slug));

  const fill = (id, list) => {
    const el = $(id);
    for (const g of list) el.appendChild(cardEl(g));
  };
  fill('#row-pop', top);
  fill('#row-new', recent);
  fill('#row-dic', sample);
}

function renderBrowse() {
  const root = $('#view-browse');
  const all = filteredGames();

  root.innerHTML =
    '<div class="page-head">' +
      '<h1>' + (state.query ? 'Résultats' : 'Parcourir') + '</h1>' +
      '<div class="chips">' +
        '<button class="chip ' + (state.source === 'all' ? 'active' : '') + '" data-src="all">Tous</button>' +
        '<button class="chip ' + (state.source === 'steamrip' ? 'active' : '') + '" data-src="steamrip">SteamRIP</button>' +
        '<button class="chip ' + (state.source === 'ankergames' ? 'active' : '') + '" data-src="ankergames">AnkerGames</button>' +
      '</div>' +
      '<span style="margin-left:auto;color:#7d8590;font-size:12.5px">' + all.length + ' jeux</span>' +
    '</div>' +
    '<div class="grid" id="grid"></div>' +
    '<div class="grid-more" id="grid-more"></div>';

  $$('.chip', root).forEach((b) => b.addEventListener('click', () => {
    state.source = b.dataset.src;
    renderBrowse();
  }));

  state.gridShown = 0;
  const grid = $('#grid');
  if (!all.length) {
    grid.innerHTML = '<div class="empty" style="grid-column:1/-1"><h2>Aucun résultat</h2></div>';
    return;
  }
  gridChunk();
}

function gridChunk() {
  const grid = $('#grid');
  if (!grid) return;
  const all = filteredGames();
  const start = state.gridShown;
  const next = Math.min(start + 60, all.length);
  const frag = document.createDocumentFragment();
  for (let i = start; i < next; i++) frag.appendChild(cardEl(all[i]));
  grid.appendChild(frag);
  state.gridShown = next;

  const more = $('#grid-more');
  if (!more) return;
  if (next < all.length) {
    more.innerHTML = '<button class="btn ghost" id="load-more">Charger plus (' + (all.length - next) + ' restants)</button>';
    $('#load-more').addEventListener('click', gridChunk);
  } else {
    more.innerHTML = '<div class="grid-end">' + all.length + ' jeux affichés</div>';
  }
}

function renderLibrary() {
  const root = $('#view-library');
  const lib = state.library || [];
  if (!lib.length) {
    root.innerHTML = emptyHtml('Bibliothèque vide', 'Installe un jeu depuis le catalogue pour le retrouver ici.');
    return;
  }
  root.innerHTML = '<div class="page-head"><h1>Bibliothèque</h1></div><div style="padding:0 34px">' +
    lib.map((it, i) =>
      '<div class="dl-item">' +
        '<div class="grow"><h4>' + esc(it.title || it.slug) + '</h4>' +
        '<div class="dl-status">' + esc(it.installDir || '') + '</div></div>' +
        '<button class="btn" data-play="' + i + '">Jouer</button>' +
        '<button class="btn ghost" data-del="' + i + '">Supprimer</button>' +
      '</div>'
    ).join('') + '</div>';

  $$('[data-play]', root).forEach((b) => b.addEventListener('click', async () => {
    const it = lib[Number(b.dataset.play)];
    const r = await window.plain.game.launch(it.slug);
    if (r && r.ok === false) toast(r.error || 'Lancement impossible');
    else toast('Lancement de ' + (it.title || it.slug) + '...');
  }));

  $$('[data-del]', root).forEach((b) => b.addEventListener('click', async () => {
    const it = lib[Number(b.dataset.del)];
    await window.plain.game.uninstall(it.slug);
    await loadLibrary();
    renderInstalledSidebar();
    renderLibrary();
    toast('Jeu supprimé');
  }));
}

function renderDownloads() {
  const root = $('#view-downloads');
  const dl = state.downloads || [];
  if (!dl.length) {
    root.innerHTML = emptyHtml('Aucun téléchargement', 'Lance une installation depuis une fiche de jeu.');
    return;
  }
  root.innerHTML = '<div class="page-head"><h1>Téléchargements</h1></div><div style="padding:0 34px">' +
    dl.map((j) =>
      '<div class="dl-item">' +
        '<div class="grow"><h4>' + esc(j.title) + '</h4>' +
        '<div class="bar"><div style="width:' + (j.progress || 0) + '%"></div></div>' +
        '<div class="dl-status">' + esc(j.status) + (j.error ? ' — ' + esc(j.error) : '') + '</div></div>' +
        '<button class="btn ghost" data-cancel="' + j.id + '">Annuler</button>' +
      '</div>'
    ).join('') + '</div>';

  $$('[data-cancel]', root).forEach((b) => b.addEventListener('click', async () => {
    await window.plain.download.cancel(Number(b.dataset.cancel));
  }));
}

/* ---------------- detail ---------------- */

function openDetail(slug) {
  const g = (state.catalog.games || []).find((x) => x.slug === slug);
  if (!g) return;
  state.detail = g;
  state.detailTab = 'apercu';
  state.view = 'detail';
  syncNav();
  renderCurrentView();
}

function renderDetail() {
  const g = state.detail;
  const root = $('#view-detail');
  if (!g) { root.innerHTML = emptyHtml('Jeu introuvable'); return; }

  const dlCount = g.downloads ? g.downloads.length : 0;

  root.innerHTML =
    '<div class="detail-backdrop" style="background-image:url(\'' + esc(coverOf(g)) + '\')"></div>' +
    '<div class="detail-head">' +
      '<div class="detail-cover"><img src="' + esc(coverOf(g)) + '" alt=""></div>' +
      '<div class="detail-info">' +
        '<h1>' + esc(g.title) + '</h1>' +
        '<div class="detail-sub">' +
          '<span>' + esc(g.source || '') + '</span>' +
          (g.size ? '<span>' + esc(g.size) + '</span>' : '') +
          (g.details && g.details.release_date ? '<span>' + esc(g.details.release_date) + '</span>' : '') +
          '<span>' + dlCount + ' lien' + (dlCount > 1 ? 's' : '') + '</span>' +
        '</div>' +
        '<div class="detail-actions">' +
          (g.downloads && g.downloads.length
            ? '<button class="btn" id="btn-install">Installer</button>'
            : '<button class="btn ghost" disabled>Pas de lien</button>') +
          '<button class="btn ghost" id="btn-import">J\'ai déjà les fichiers</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="tabs">' +
      '<button class="tab ' + (state.detailTab === 'apercu' ? 'active' : '') + '" data-tab="apercu">Aperçu</button>' +
      '<button class="tab ' + (state.detailTab === 'medias' ? 'active' : '') + '" data-tab="medias">Médias</button>' +
      '<button class="tab ' + (state.detailTab === 'config' ? 'active' : '') + '" data-tab="config">Configuration</button>' +
      '<button class="tab ' + (state.detailTab === 'fichiers' ? 'active' : '') + '" data-tab="fichiers">Fichiers</button>' +
    '</div>' +
    '<div class="tab-body" id="tab-body"></div>';

  $$('.tab', root).forEach((b) => b.addEventListener('click', () => {
    state.detailTab = b.dataset.tab;
    renderDetail();
  }));

  const installBtn = $('#btn-install');
  if (installBtn) installBtn.addEventListener('click', () => startInstall(g));

  $('#btn-import').addEventListener('click', async () => {
    const r = await window.plain.game.importFolder();
    if (r && r.ok) { await loadLibrary(); renderInstalledSidebar(); toast('Jeu ajouté à la bibliothèque'); }
    else if (r && r.error) toast(r.error);
  });

  renderTabBody(g);
}

function renderTabBody(g) {
  const body = $('#tab-body');
  if (state.detailTab === 'apercu') {
    body.innerHTML = '<p>' + esc(g.description || 'Pas de description.') + '</p>';
  } else if (state.detailTab === 'medias') {
    const shots = g.screenshots || [];
    body.innerHTML = shots.length
      ? '<div class="shots">' + shots.map((s) => '<img src="' + esc(s) + '" alt="">').join('') + '</div>'
      : '<p>Pas de médias.</p>';
  } else if (state.detailTab === 'config') {
    const req = g.requirements || {};
    const min = req.minimum || {};
    const rec = req.recommended || {};
    const rows = [
      ['Système', min.os, rec.os],
      ['Processeur', min.cpu, rec.cpu],
      ['RAM', min.ram, rec.ram],
      ['Carte graphique', min.gpu, rec.gpu],
      ['Stockage', min.storage, rec.storage],
    ];
    body.innerHTML =
      '<h3>Minimum</h3><div class="spec-grid">' +
      rows.map((r) => '<div class="k">' + r[0] + '</div><div>' + esc(r[1] || '—') + '</div>').join('') +
      '</div><h3>Recommandé</h3><div class="spec-grid">' +
      rows.map((r) => '<div class="k">' + r[0] + '</div><div>' + esc(r[2] || '—') + '</div>').join('') +
      '</div>';
  } else if (state.detailTab === 'fichiers') {
    const dls = g.downloads || [];
    if (!dls.length) { body.innerHTML = '<p>Pas de lien de téléchargement.</p>'; return; }
    body.innerHTML = dls.map((d, i) =>
      '<div class="dl-row">' +
        '<div><div class="dl-host">' + esc(d.host || 'lien') + '</div>' +
        '<div class="dl-label">' + esc(d.label || d.url) + '</div></div>' +
        '<button class="btn" data-dl="' + i + '">Télécharger</button>' +
      '</div>'
    ).join('');
    $$('[data-dl]', body).forEach((b) => b.addEventListener('click', async () => {
      const d = dls[Number(b.dataset.dl)];
      await startInstall(g, d);
    }));
  }
}

async function startInstall(g, d) {
  const list = g.downloads || [];
  if (!list.length) { toast('Aucun lien disponible'); return; }
  const pick = d || list.slice().sort((a, b) => hostRank(b.host) - hostRank(a.host))[0];
  const job = await window.plain.download.start({
    slug: g.slug,
    title: g.title,
    url: pick.url,
    host: pick.host,
  });
  state.downloads.push(job);
  state.view = 'downloads';
  syncNav();
  renderCurrentView();
  toast('Téléchargement lancé : ' + g.title);
}

function hostRank(host) {
  const h = String(host || '').toLowerCase();
  if (h.includes('pixeldrain')) return 100;
  if (h.includes('dropbox')) return 90;
  if (h.includes('gofile')) return 80;
  if (h.includes('mediafire')) return 70;
  if (h.includes('kraken')) return 60;
  if (h.includes('workupload')) return 60;
  return 10;
}

/* ---------------- downloads events ---------------- */

function bindDownloads() {
  window.plain.download.on((ev) => {
    const j = ev.job;
    if (!j) return;
    const idx = state.downloads.findIndex((x) => x.id === j.id);
    if (idx >= 0) state.downloads[idx] = j;
    else state.downloads.push(j);
    if (state.view === 'downloads') renderDownloads();
    if (ev.event === 'done') {
      loadLibrary().then(renderInstalledSidebar);
      toast('Installation terminée : ' + j.title);
    }
    if (ev.event === 'error') toast('Erreur : ' + (j.error || 'téléchargement'), 5000);
  });
}

/* ---------------- init ---------------- */

async function init() {
  bindChrome();
  bindDownloads();
  bindScrape();
  await reloadAll();

  try {
    const s = await window.plain.scrape.state();
    if (s && s.running) {
      state.boot.done = s.done || 0;
      state.boot.total = s.total || 2800;
      state.boot.startedAt = Date.now();
      showBoot();
    }
  } catch (e) {}
}

document.addEventListener('DOMContentLoaded', init);
'''


write("package.json", PACKAGE)
write(".gitignore", GITIGNORE)
write("main.js", MAIN)
write("preload.js", PRELOAD)
write("src/main/catalog.js", CATALOG)
write("src/main/library.js", LIBRARY)
write("src/main/hosts.js", HOSTS)
write("src/main/installer.js", INSTALLER)
write("src/main/game-launcher.js", GAMELAUNCHER)
write("src/main/downloader.js", DOWNLOADER)
write("src/main/autoscrape.js", AUTOSCRAPE)
write("src/renderer/index.html", INDEX)
write("src/renderer/style.css", STYLE)
write("src/renderer/app.js", APP)
print("done")