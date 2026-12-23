'use strict';
/**
 * updater.js — vérification des mises à jour de Plain OS.
 * Le dépôt publie un `catalog/version.json` :
 * { "version": "0.2.0", "notes": "…", "url": "https://…/Plain-0.2.0.zip", "sha256": "…" }
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { streamResponseToFile } = require('./transfer');

function compareVersions(a, b) {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x < y) return -1;
    if (x > y) return 1;
  }
  return 0;
}

function isVersionJson(raw) {
  return raw && typeof raw.version === 'string' && /^\d+\.\d+\.\d+$/.test(raw.version);
}

async function fetchVersion(url, opts = {}) {
  const fetchImpl = opts.fetch || globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs || 15000);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: { accept: 'application/json', 'user-agent': 'PlainOS/0.1' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} pour ${url}`);
    const raw = await res.json();
    if (!isVersionJson(raw)) throw new Error('version.json invalide');
    return {
      version: raw.version,
      notes: typeof raw.notes === 'string' ? raw.notes : '',
      url: typeof raw.url === 'string' ? raw.url : null,
      sha256: typeof raw.sha256 === 'string' ? raw.sha256.toLowerCase() : null,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function check(currentVersion, url, opts = {}) {
  const out = { current: currentVersion, latest: null, updateAvailable: false, notes: '', url: null, error: null };
  try {
    const remote = await fetchVersion(url, opts);
    out.latest = remote.version;
    out.notes = remote.notes;
    out.url = remote.url;
    out.updateAvailable = compareVersions(remote.version, currentVersion) > 0;
  } catch (err) {
    out.error = err && err.message ? err.message : String(err);
  }
  return out;
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function downloadUpdate(url, destDir, opts = {}) {
  const parsedUrl = new URL(url);
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw new Error('Seules les URL HTTP(S) sont prises en charge');
  }
  if (opts.sha256 && !/^[0-9a-fA-F]{64}$/.test(opts.sha256)) {
    throw new Error('Empreinte SHA-256 invalide');
  }
  await fsp.mkdir(destDir, { recursive: true });
  const target = path.join(destDir, path.basename(parsedUrl.pathname) || 'update.zip');
  const fetchImpl = opts.fetch || globalThis.fetch;
  const res = await fetchImpl(url, { headers: { 'user-agent': 'PlainOS/0.1' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} pour ${url}`);
  const result = await streamResponseToFile(res.body, target, { onProgress: opts.onProgress });
  if (opts.sha256 && opts.sha256.toLowerCase() !== result.sha256.toLowerCase()) {
    await fsp.rm(target, { force: true }).catch(() => {});
    throw new Error('Empreinte SHA-256 incorrecte');
  }
  return target;
}

module.exports = { compareVersions, fetchVersion, check, downloadUpdate, sha256File };
