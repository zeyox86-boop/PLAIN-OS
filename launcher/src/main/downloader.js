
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
