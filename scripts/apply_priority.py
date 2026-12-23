# -*- coding: utf-8 -*-
"""apply_priority.py - file d'installation prioritaire (GTA / Jouer en 1er)."""
import os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LAUNCHER = os.path.join(ROOT, 'launcher')

def read(p):
    with open(p, 'r', encoding='utf-8', newline='') as f:
        return f.read().replace('\r\n', '\n')

def write(p, text):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    print('WROTE', os.path.relpath(p, ROOT), '-', len(text), 'octets')

DOWNLOADER_JS = r"""
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const http = require('http');
const { BrowserWindow } = require('electron');
const hosts = require('./hosts');
const installer = require('./installer');
const gameLauncher = require('./game-launcher');
const library = require('./library');
const priority = require('./priority');

const MAX_CONCURRENT = 1;
const JOBS = new Map();
const ACTIVE = new Set();
let seq = 0;

function send(payload) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('download:event', payload);
  }
}

function pendingOrder() {
  return priority.order(
    Array.from(JOBS.values()).filter((j) => !ACTIVE.has(j.id) && j.status === 'pending')
  );
}

function rankOf(job) {
  if (ACTIVE.has(job.id)) return 0;
  const idx = pendingOrder().indexOf(job);
  if (idx < 0) return 9999;
  return idx + 1;
}

function snapshot(job) {
  const s = Object.assign({}, job);
  delete s.ctl;
  s.active = ACTIVE.has(job.id);
  s.rank = s.active ? 0 : rankOf(job);
  return s;
}

function broadcastQueue() {
  for (const j of JOBS.values()) send({ event: 'update', job: snapshot(j) });
}

function downloadTo(url, dest, onProgress, redirects, ctl) {
  if (redirects === undefined) redirects = 5;
  return new Promise((resolve, reject) => {
    if (ctl && ctl.canceled) return reject(new Error('canceled'));
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return downloadTo(next, dest, onProgress, redirects - 1, ctl).then(resolve, reject);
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
    if (ctl) ctl.req = req;
    req.on('error', (e) => reject(ctl && ctl.canceled ? new Error('canceled') : e));
  });
}

async function run(job) {
  const ctl = job.ctl = { canceled: false, req: null };
  const bail = () => { if (ctl.canceled) throw new Error('canceled'); };

  job.status = 'resolving';
  send({ event: 'update', job: snapshot(job) });
  const resolved = await hosts.resolve({ url: job.url, host: job.host });
  bail();

  const tmp = path.join(os.tmpdir(), 'plain-console', job.slug);
  fs.mkdirSync(tmp, { recursive: true });
  const name = resolved.name || (job.slug + '.bin');
  const file = path.join(tmp, name);

  job.status = 'downloading';
  send({ event: 'update', job: snapshot(job) });
  await downloadTo(resolved.url, file, (p) => {
    job.progress = p;
    send({ event: 'update', job: snapshot(job) });
  }, 5, ctl);
  bail();

  job.status = 'extracting';
  send({ event: 'update', job: snapshot(job) });
  const dest = path.join(os.homedir(), 'Games', 'PLAIN', job.slug);
  const kind = installer.kindOf(file);
  if (kind === 'unknown') throw new Error('format inconnu: ' + path.basename(file));
  await installer.extract(file, dest);
  bail();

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
}

function start(job) {
  ACTIVE.add(job.id);
  job.startedAt = Date.now();
  send({ event: 'update', job: snapshot(job) });
  run(job)
    .then(() => finish(job, 'done'))
    .catch((e) => {
      const msg = String((e && e.message) || e);
      if (job.canceled || msg === 'canceled') finish(job, 'canceled');
      else { job.status = 'error'; job.error = msg; finish(job, 'error'); }
    });
}

function finish(job, kind) {
  ACTIVE.delete(job.id);
  JOBS.delete(job.id);
  if (priority.getPinned() === job.slug) priority.pin(null);
  if (kind === 'error') send({ event: 'error', job: snapshot(job) });
  else if (kind === 'canceled') send({ event: 'canceled', job: snapshot(job) });
  broadcastQueue();
  pump();
}

function pump() {
  while (ACTIVE.size < MAX_CONCURRENT) {
    const next = priority.pickNext(
      Array.from(JOBS.values()).filter((j) => !ACTIVE.has(j.id) && j.status === 'pending')
    );
    if (!next) break;
    start(next);
  }
}

function installGame(payload) {
  payload = payload || {};
  const slug = payload.slug || ('game-' + (seq + 1));
  const title = payload.title || 'Jeu';
  const existing = Array.from(JOBS.values()).find(
    (j) => j.slug === slug && (j.status === 'pending' || ACTIVE.has(j.id))
  );
  if (existing) {
    if (payload.pin) { existing.opts.pin = true; priority.pin(slug); }
    broadcastQueue();
    return snapshot(existing);
  }
  const id = ++seq;
  const job = {
    id: id,
    slug: slug,
    title: title,
    host: payload.host || '',
    url: payload.url || '',
    status: 'pending',
    progress: 0,
    error: '',
    dir: '',
    priority: payload.priority || '',
    game: { slug: slug, title: title, priority: payload.priority || '' },
    opts: { pin: !!payload.pin, starred: !!payload.starred },
    enqueuedAt: Date.now(),
    ctl: null,
  };
  if (payload.pin) priority.pin(slug);
  JOBS.set(id, job);
  send({ event: 'created', job: snapshot(job) });
  pump();
  return snapshot(job);
}

function pin(slug) {
  if (!slug) return false;
  let found = false;
  for (const j of JOBS.values()) {
    if (j.slug === slug && j.status === 'pending') { j.opts.pin = true; found = true; }
  }
  if (found) { priority.pin(slug); broadcastQueue(); }
  pump();
  return found;
}

function unpin(slug) {
  for (const j of JOBS.values()) if (j.slug === slug) j.opts.pin = false;
  if (priority.getPinned() === slug) priority.pin(null);
  broadcastQueue();
  pump();
  return true;
}

function cancel(id) {
  const job = JOBS.get(id);
  if (!job) return false;
  job.canceled = true;
  if (ACTIVE.has(id)) {
    if (job.ctl) {
      job.ctl.canceled = true;
      if (job.ctl.req) { try { job.ctl.req.destroy(); } catch (_) {} }
    }
    job.status = 'canceled';
    send({ event: 'update', job: snapshot(job) });
    return true;
  }
  job.status = 'canceled';
  JOBS.delete(id);
  send({ event: 'canceled', job: snapshot(job) });
  broadcastQueue();
  pump();
  return true;
}

function activeJobs() {
  return Array.from(JOBS.values()).map(snapshot);
}

module.exports = { installGame, cancel, pin, unpin, activeJobs };
"""

PRELOAD_JS = r"""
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
"""

MAIN_BLOCK = r"""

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
"""

NEW_RENDER = r"""function renderDownloads() {
  const root = $('#view-downloads');
  const dl = (state.downloads || []).slice().sort((a, b) => {
    const ra = (a.rank == null ? 9999 : a.rank);
    const rb = (b.rank == null ? 9999 : b.rank);
    return ra - rb;
  });
  if (!dl.length) {
    root.innerHTML = emptyHtml('Aucun telechargement', 'Lance une installation depuis une fiche de jeu.');
    return;
  }
  root.innerHTML = '<div class="page-head"><h1>Telechargements</h1></div><div style="padding:0 34px">' +
    dl.map((j) => {
      const pct = Math.max(0, Math.min(100, Math.round(j.progress || 0)));
      const label = j.active
        ? (j.status === 'downloading' ? (pct + '%') : j.status)
        : ('file #' + (j.rank == null ? '?' : j.rank));
      return '<div class="dl-row">' +
        '<div style="flex:1;min-width:0">' +
          '<div class="dl-host">' + esc(j.title || j.slug) + ' <span style="opacity:.55">- ' + esc(label) + '</span></div>' +
          '<div class="dl-label">' + esc((j.host || '') + (j.error ? ' - ' + j.error : '')) + '</div>' +
          '<div style="height:6px;background:rgba(255,255,255,.08);border-radius:4px;margin-top:8px;overflow:hidden">' +
            '<div style="height:100%;width:' + pct + '%;background:#7c5cff;transition:width .15s"></div>' +
          '</div>' +
        '</div>' +
        (!j.active && j.status === 'pending' && j.rank !== 1
          ? '<button class="btn" data-pin="' + esc(j.slug) + '">Jouer en 1er</button>'
          : '') +
        '<button class="btn ghost" data-cancel="' + j.id + '">Annuler</button>' +
      '</div>';
    }).join('') +
  '</div>';
  $$('[data-cancel]', root).forEach((b) => b.addEventListener('click', async () => {
    await window.plain.download.cancel(Number(b.dataset.cancel));
  }));
  $$('[data-pin]', root).forEach((b) => b.addEventListener('click', async () => {
    await window.plain.download.pin(b.dataset.pin);
    toast('Passe en 1er : ' + b.dataset.pin);
  }));
}"""

DELEGATED = r"""

/* pin-delegated */
document.addEventListener('click', async (ev) => {
  const t = (ev.target && ev.target.closest) ? ev.target.closest('[data-pin-detail]') : null;
  if (!t) return;
  const slug = t.getAttribute('data-pin-detail');
  const games = (state && state.catalog && state.catalog.games) || [];
  const g = games.find((x) => x.slug === slug);
  if (!g) return;
  const queued = (state.downloads || []).find(
    (j) => j.slug === slug && j.status !== 'done' && j.status !== 'error'
  );
  if (queued) {
    await window.plain.download.pin(slug);
    toast('Priorite : ' + g.title);
    return;
  }
  const dls = g.downloads || [];
  if (!dls.length) { toast('Pas de lien pour ce jeu'); return; }
  const pick = dls.slice().sort((a, b) => hostRank(b.host) - hostRank(a.host))[0];
  await window.plain.download.start({
    slug: g.slug, title: g.title, url: pick.url, host: pick.host, pin: true,
  });
  toast('Telechargement prioritaire : ' + g.title);
});
"""

def main():
    prio = os.path.join(LAUNCHER, 'src', 'main', 'priority.js')
    if not os.path.exists(prio):
        print('ERREUR: launcher/src/main/priority.js manquant.')
        return 1
    print('OK priority.js present')

    write(os.path.join(LAUNCHER, 'src', 'main', 'downloader.js'), DOWNLOADER_JS)
    write(os.path.join(LAUNCHER, 'preload.js'), PRELOAD_JS)

    main_path = os.path.join(LAUNCHER, 'main.js')
    ms = read(main_path)
    if '/* priority-ipc */' in ms:
        print('main.js deja patche')
    else:
        write(main_path, ms.rstrip() + '\n' + MAIN_BLOCK)
        print('PATCH main.js (IPC download:pin / download:unpin)')

    app_path = os.path.join(LAUNCHER, 'src', 'renderer', 'app.js')
    s = read(app_path)

    m = re.search(r"function renderDownloads\(\) \{.*?\n\}\n", s, re.S)
    if not m:
        print('ERREUR: renderDownloads introuvable dans app.js')
        return 1
    s = s[:m.start()] + NEW_RENDER + '\n' + s[m.end():]
    print('PATCH app.js : renderDownloads')

    needle = "'<button class=\"btn\" id=\"btn-install\">Installer</button>'"
    if needle in s:
        repl = needle + " + '<button class=\"btn ghost\" data-pin-detail=\"' + esc(g.slug) + '\">Jouer en 1er</button>'"
        s = s.replace(needle, repl, 1)
        print('PATCH app.js : bouton Jouer en 1er (fiche jeu)')
    else:
        print('WARN: bouton btn-install introuvable - fiche non patchee')

    if '/* pin-delegated */' not in s:
        s = s.rstrip() + '\n' + DELEGATED
        print('PATCH app.js : handler data-pin-detail')
    else:
        print('app.js deja patche')

    write(app_path, s)
    print('TERMINE')
    return 0

if __name__ == '__main__':
    sys.exit(main())