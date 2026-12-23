// language: JavaScript, file: launcher/src/main/downloader.js
// Orchestration : resolve → download stream (Range/resume) → extract 7z → find exe → register.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const hosts = require('./hosts');
const installer = require('./installer');
const library = require('./library');
const gameLauncher = require('./game-launcher');

let _dataDir = null, _send = null;
const jobs = new Map();

function init(dataDir, send) { _dataDir = dataDir; _send = send; }
function emit(event, payload) { if (_send) _send('download:event', { event, ...payload }); }

function serialize(job) {
  return {
    id: job.id, slug: job.slug, title: job.title, host: job.host,
    state: job.state, error: job.error,
    parts: job.parts.map(p => ({
      index: p.index, label: p.label, status: p.status,
      received: p.received, total: p.total, speed: p.speed || 0,
    })),
    extractPercent: job.extractPercent || 0,
  };
}

async function installGame(payload) {
  const { slug, title, hostName, downloads } = payload;
  const job = {
    id: 'job-' + slug + '-' + Date.now().toString(36),
    slug, title: title || slug, host: hostName,
    state: 'pending', error: null, extractPercent: 0,
    canceled: false,
    parts: downloads.map((d, i) => ({
      index: i, label: d.label || `Part ${i + 1}`,
      url: d.url, resolved: null, destPath: null,
      received: 0, total: 0, status: 'pending', speed: 0,
    })),
    startedAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);
  emit('job:created', { job: serialize(job) });
  runJob(job).catch(err => {
    job.state = 'error'; job.error = String(err && err.message || err);
    emit('job:error', { job: serialize(job), error: job.error });
  });
  return { jobId: job.id };
}

async function runJob(job) {
  job.state = 'resolving';
  emit('job:state', { job: serialize(job) });

  const tmpDir = path.join(_dataDir, 'tmp', job.slug);
  fs.mkdirSync(tmpDir, { recursive: true });

  for (let i = 0; i < job.parts.length; i++) {
    const p = job.parts[i];
    try {
      const res = await hosts.resolve(p.url);
      p.resolved = matchByLabel(res.files, p.label) || res.files[0];
    } catch (err) {
      p.status = 'error'; p.error = String(err.message || err);
      job.state = 'error'; job.error = `part ${i + 1} : ${err.message || err}`;
      emit('job:error', { job: serialize(job), error: job.error });
      return;
    }
  }

  job.state = 'downloading';
  emit('job:state', { job: serialize(job) });

  for (let i = 0; i < job.parts.length; i++) {
    if (job.canceled) { job.state = 'canceled'; return emit('job:canceled', { job: serialize(job) }); }
    const p = job.parts[i];
    p.destPath = path.join(tmpDir, `part-${String(i + 1).padStart(3, '0')}.bin`);
    await downloadFile(p, job);
  }

  job.state = 'extracting';
  emit('job:state', { job: serialize(job) });

  const installDir = path.join(os.homedir(), 'Games', 'PLAIN', job.slug);
  fs.mkdirSync(installDir, { recursive: true });

  const parts = job.parts.map(p => p.destPath);
  await installer.extractParts(parts, installDir, job.slug, ev => {
    job.extractPercent = ev.percent;
    emit('extract:progress', { jobId: job.id, percent: ev.percent });
  });

  const exe = gameLauncher.findExecutable(installDir);
  if (!exe) {
    job.state = 'error';
    job.error = 'aucun .exe trouvé après extraction';
    emit('job:error', { job: serialize(job), error: job.error });
    return;
  }

  library.add({
    slug: job.slug, title: job.title,
    installDir, exe,
    sizeBytes: job.parts.reduce((s, p) => s + (p.received || 0), 0),
    installedAt: new Date().toISOString(),
  });

  job.state = 'done';
  job.installDir = installDir;
  job.exe = exe;
  emit('job:done', { job: serialize(job) });
}

function matchByLabel(files, label) {
  const m = /(?:part|pt|p)[\s._-]*(\d+)/i.exec(label || '');
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return files.find(f => {
    const nm = (f.filename || '').toLowerCase();
    return nm.includes(`part${String(n).padStart(2, '0')}`) || nm.includes(`part${n}`) ||
           nm.includes(`.p${String(n).padStart(2, '0')}.`) || nm.includes(`.r0${n}`);
  });
}

async function downloadFile(part, job) {
  const { url, size } = part.resolved;
  const dest = part.destPath;
  fs.mkdirSync(path.dirname(dest), { recursive: true });

  let existing = fs.existsSync(dest) ? fs.statSync(dest).size : 0;
  if (size && existing === size) { part.received = existing; part.total = size; part.status = 'done'; emit('job:progress', { job: serialize(job) }); return; }

  part.status = 'downloading';
  emit('job:progress', { job: serialize(job) });

  const headers = {};
  if (existing > 0) headers.Range = `bytes=${existing}-`;
  const res = await fetch(url, { headers, redirect: 'follow' });
  if (!res.ok && res.status !== 206) throw new Error(`HTTP ${res.status}`);

  const contentLen = Number(res.headers.get('content-length')) || 0;
  part.total = size || (existing + contentLen);
  part.received = existing;

  const writer = fs.createWriteStream(dest, { flags: existing > 0 ? 'a' : 'w' });
  const reader = res.body.getReader();
  let lastEmit = Date.now(), bytesThisSec = 0;

  try {
    while (true) {
      if (job.canceled) { reader.cancel(); writer.end(); throw new Error('annulé'); }
      const { done, value } = await reader.read();
      if (done) break;
      writer.write(value);
      part.received += value.length;
      bytesThisSec += value.length;
      const now = Date.now();
      if (now - lastEmit > 500) {
        part.speed = bytesThisSec / ((now - lastEmit) / 1000);
        bytesThisSec = 0; lastEmit = now;
        emit('job:progress', { job: serialize(job) });
      }
    }
  } finally {
    writer.end();
    await new Promise(r => writer.once('close', r));
  }

  part.status = 'done';
  emit('job:progress', { job: serialize(job) });
}

function activeJobs() { return [...jobs.values()].map(serialize); }
function cancel(id) {
  const j = jobs.get(id);
  if (!j) return false;
  j.canceled = true;
  return true;
}

module.exports = { init, installGame, activeJobs, cancel };
