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
