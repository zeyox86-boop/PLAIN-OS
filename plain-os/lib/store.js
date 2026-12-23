'use strict';
/**
 * store.js — persistance de la bibliothèque et des réglages Plain OS.
 * Ce module est volontairement sans dépendance et sans import Electron :
 * il peut donc être testé tel quel avec `node --test`.
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const SCHEMA_VERSION = 1;
const FILE_NAME = 'library.json';
const GAME_KINDS = ['linux', 'appimage', 'catalog', 'windows'];
const DEFAULT_SETTINGS = {
  catalogUrl: 'https://raw.githubusercontent.com/nxfrz/PLAIN-CONSOLE/main/catalog/manifest.json',
  updateUrl: 'https://raw.githubusercontent.com/nxfrz/PLAIN-CONSOLE/main/catalog/version.json',
  ninogamesRepo: 'nino-exe/ninogames',
  language: 'fr',
  gamesDir: '~/Games',
};

function defaultData() {
  return { version: SCHEMA_VERSION, settings: { ...DEFAULT_SETTINGS }, games: [] };
}

function dataDir() {
  return (
    process.env.PLAIN_OS_DATA_DIR ||
    path.join(process.env.PLAIN_OS_HOME || process.env.HOME || '/tmp', '.plain-os')
  );
}

function file() { return path.join(dataDir(), FILE_NAME); }

function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isStringArray(v) { return Array.isArray(v) && v.every((x) => typeof x === 'string'); }

function validateGame(input) {
  const errors = [];
  if (!isObject(input)) return { ok: false, errors: ['entrée non objet'] };
  if (typeof input.id !== 'string' || input.id.length === 0) errors.push('id manquant');
  if (typeof input.title !== 'string' || input.title.trim().length === 0) { errors.push('title manquant'); }
  if (!GAME_KINDS.includes(input.kind)) { errors.push(`kind invalide (attendu: ${GAME_KINDS.join(', ')})`); }
  if (typeof input.path !== 'string' || input.path.length === 0) { errors.push('path manquant'); }
  if (input.args !== undefined && !isStringArray(input.args)) errors.push('args invalide');
  if (input.icon !== undefined && input.icon !== null && typeof input.icon !== 'string') { errors.push('icon invalide'); }
  if (input.cover !== undefined && input.cover !== null && typeof input.cover !== 'string') { errors.push('cover invalide'); }
  if (input.source !== undefined && typeof input.source !== 'string') errors.push('source invalide');
  if (input.addedAt !== undefined && typeof input.addedAt !== 'number') errors.push('addedAt invalide');
  if (input.lastPlayedAt !== undefined && input.lastPlayedAt !== null && typeof input.lastPlayedAt !== 'number') { errors.push('lastPlayedAt invalide'); }
  if (input.playtime !== undefined && typeof input.playtime !== 'number') errors.push('playtime invalide');
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    game: {
      id: input.id,
      title: input.title.trim(),
      kind: input.kind,
      path: input.path,
      args: input.args ? input.args.slice() : [],
      icon: input.icon || null,
      cover: input.cover || null,
      description: typeof input.description === 'string' ? input.description : '',
      source: typeof input.source === 'string' ? input.source : 'local',
      addedAt: typeof input.addedAt === 'number' ? input.addedAt : Date.now(),
      lastPlayedAt: typeof input.lastPlayedAt === 'number' ? input.lastPlayedAt : null,
      playtime: typeof input.playtime === 'number' ? input.playtime : 0,
    },
  };
}

async function load() {
  try {
    const raw = await fsp.readFile(file(), 'utf8');
    const data = JSON.parse(raw);
    if (!isObject(data)) return defaultData();
    return {
      version: SCHEMA_VERSION,
      settings: { ...DEFAULT_SETTINGS, ...(isObject(data.settings) ? data.settings : {}) },
      games: Array.isArray(data.games) ? data.games : [],
    };
  } catch {
    return defaultData();
  }
}

async function save(data) {
  await fsp.mkdir(dataDir(), { recursive: true });
  const tmp = `${file()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fsp.rename(tmp, file());
  return data;
}

async function listGames() { return (await load()).games; }
async function getGame(id) { return (await load()).games.find((g) => g.id === id) || null; }

async function addGame(input) {
  const data = await load();
  const candidate = { ...input, id: input.id || crypto.randomUUID(), addedAt: Date.now() };
  const v = validateGame(candidate);
  if (!v.ok) throw new Error(`Jeu invalide: ${v.errors.join(', ')}`);
  const existing = data.games.findIndex((g) => g.id === v.game.id);
  if (existing >= 0) data.games[existing] = v.game;
  else data.games.push(v.game);
  await save(data);
  return v.game;
}

async function updateGame(id, patch) {
  const data = await load();
  const idx = data.games.findIndex((g) => g.id === id);
  if (idx < 0) throw new Error(`Jeu introuvable: ${id}`);
  data.games[idx] = { ...data.games[idx], ...patch };
  await save(data);
  return data.games[idx];
}

async function removeGame(id) {
  const data = await load();
  data.games = data.games.filter((g) => g.id !== id);
  await save(data);
  return true;
}

async function recordPlay(id) {
  const data = await load();
  const game = data.games.find((g) => g.id === id);
  if (!game) return null;
  game.lastPlayedAt = Date.now();
  await save(data);
  return game;
}

async function addPlaytime(id, seconds) {
  const data = await load();
  const game = data.games.find((g) => g.id === id);
  if (!game) return null;
  game.playtime = (game.playtime || 0) + Math.max(0, seconds);
  await save(data);
  return game;
}

function getSettings() { return { ...DEFAULT_SETTINGS, ...defaultData().settings }; }

module.exports = {
  defaultData,
  load,
  save,
  listGames,
  getGame,
  addGame,
  updateGame,
  removeGame,
  recordPlay,
  addPlaytime,
  getSettings,
  validateGame,
  GAME_KINDS,
  DEFAULT_SETTINGS,
};
