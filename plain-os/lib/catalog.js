'use strict';
/**
 * catalog.js — lecture d'un catalogue de jeux distant (manifeste JSON).
 * Format attendu :
 * { "name": "Catalogue Plain", "version": "1",
 *   "games": [ { "id": "...", "title": "...", "kind": "appimage",
 *                "url": "https://…/AppImage", "sha256": "…", "cover": "https://…" } ] }
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { streamResponseToFile } = require('./transfer');

const KINDS = ['linux', 'appimage', 'catalog', 'windows'];
const DEFAULT_TIMEOUT_MS = 15000;

function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function validateManifest(raw) {
  const errors = [];
  if (!isObject(raw)) return { ok: false, errors: ['manifeste non objet'], manifest: null };
  if (typeof raw.name !== 'string' || raw.name.trim() === '') errors.push('name manquant');
  if (!Array.isArray(raw.games)) { errors.push('games manquant'); return { ok: false, errors, manifest: null }; }

  const games = [];
  raw.games.forEach((g, i) => {
    if (!isObject(g)) { errors.push(`games[${i}] : non objet`); return; }
    if (typeof g.id !== 'string' || g.id.trim() === '') errors.push(`games[${i}].id manquant`);
    if (typeof g.title !== 'string' || g.title.trim() === '') { errors.push(`games[${i}].title manquant`); }
    const kind = KINDS.includes(g.kind) ? g.kind : 'linux';
    const hasUrl = typeof g.url === 'string' && g.url.length > 0;
    const hasPath = typeof g.path === 'string' && g.path.length > 0;
    if (!hasUrl && !hasPath) errors.push(`games[${i}] : ni url ni path`);
    if (g.sha256 !== undefined && !/^[0-9a-fA-F]{64}$/.test(String(g.sha256))) {
      errors.push(`games[${i}].sha256 invalide`);
    }
    if (errors.some((e) => e.startsWith(`games[${i}]`))) return;
    games.push({
      id: String(g.id).trim(),
      title: String(g.title).trim(),
      kind,
      url: hasUrl ? g.url : null,
      path: hasPath ? g.path : null,
      sha256: g.sha256 ? String(g.sha256).toLowerCase() : null,
      cover: typeof g.cover === 'string' ? g.cover : null,
      description: typeof g.description === 'string' ? g.description : '',
      source: typeof g.source === 'string' ? g.source : 'catalog',
      version: typeof g.version === 'string' ? g.version : null,
    });
  });

  const manifest = {
    name: typeof raw.name === 'string' ? raw.name : 'Catalogue',
    version: typeof raw.version === 'string' ? raw.version : '1',
    updated: typeof raw.updated === 'string' ? raw.updated : null,
    games,
  };
  return { ok: errors.length === 0, errors, manifest };
}

function normalizeManifest(raw) {
  if (Array.isArray(raw)) return validateManifest({ name: 'Catalogue', version: '1', games: raw });
  return validateManifest(raw);
}

async function fetchManifest(url, opts = {}) {
  if (typeof url !== 'string' || !/^https?:\/\//.test(url)) {
    throw new Error('URL de catalogue invalide (http/https attendu)');
  }
  const fetchImpl = opts.fetch || globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs || DEFAULT_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: controller.signal, headers: { accept: 'application/json', 'user-agent': 'PlainOS/0.1' } });
    if (!res.ok) throw new Error(`HTTP ${res.status} pour ${url}`);
    const raw = await res.json();
    const v = normalizeManifest(raw);
    if (!v.ok) throw new Error(`Manifeste invalide: ${v.errors.join(', ')}`);
    return v.manifest;
  } finally {
    clearTimeout(timer);
  }
}

async function installFromUrl(entry, destDir, opts = {}) {
  if (!entry || !entry.url) throw new Error('Entrée sans URL');
  const parsed = new URL(entry.url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Seules les URL HTTP(S) sont prises en charge');
  await fsp.mkdir(destDir, { recursive: true });
  const safeName = path.basename(parsed.pathname) || `${entry.id || 'game'}`;
  const target = path.join(destDir, safeName);
  const fetchImpl = opts.fetch || globalThis.fetch;
  const res = await fetchImpl(entry.url, { headers: { 'user-agent': 'PlainOS/0.1' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} pour ${entry.url}`);
  const result = await streamResponseToFile(res.body, target, { onProgress: opts.onProgress });
  if (entry.sha256 && entry.sha256.toLowerCase() !== result.sha256.toLowerCase()) {
    await fsp.rm(target, { force: true }).catch(() => {});
    throw new Error('Empreinte SHA-256 incorrecte');
  }
  return target;
}

module.exports = { validateManifest, normalizeManifest, fetchManifest, installFromUrl, KINDS };
