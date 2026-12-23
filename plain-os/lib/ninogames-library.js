'use strict';

/**
 * Read-only bridge to the local NinoGames library on Windows.
 * This imports installed executable paths only; it never downloads game files.
 */

const fs = require('fs');
const path = require('path');

const DATABASE_NAME = 'sudata.json';
const APP_DATA_FOLDER = 'NinoGames';

function defaultLibraryPath(appDataPath) {
  if (typeof appDataPath !== 'string' || !appDataPath.trim()) {
    throw new Error('Chemin AppData invalide');
  }
  return path.win32.join(appDataPath, APP_DATA_FOLDER, DATABASE_NAME);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isInsideDirectory(root, target, pathApi) {
  const relative = pathApi.relative(pathApi.resolve(root), pathApi.resolve(target));
  const compared = pathApi.sep === '\\' ? relative.toLowerCase() : relative;
  const parentPrefix = `..${pathApi.sep}`;
  return compared !== '..' && !compared.startsWith(parentPrefix) && !pathApi.isAbsolute(relative);
}

function parseLaunchArgs(value) {
  if (Array.isArray(value)) return value.filter((arg) => typeof arg === 'string');
  if (typeof value !== 'string' || !value.trim()) return [];
  // Match NinoGames' own launch behavior, which splits launchArgs on whitespace.
  return value.trim().split(/\s+/);
}

function safeCover(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function normalizeEntry(id, entry, options = {}) {
  const fsDep = options.fs || fs;
  const pathApi = options.path || path.win32;
  if (typeof id !== 'string' || !id.trim() || !isObject(entry) || entry.status !== 'installed') return null;

  const executable = typeof entry.execPath === 'string' ? entry.execPath.trim() : '';
  const installDir = typeof entry.installDir === 'string' ? entry.installDir.trim() : '';
  if (!executable || !installDir || !pathApi.isAbsolute(executable) || !pathApi.isAbsolute(installDir)) return null;
  if (pathApi.extname(executable).toLowerCase() !== '.exe') return null;

  const resolvedExecutable = pathApi.resolve(executable);
  const resolvedInstallDir = pathApi.resolve(installDir);
  if (!isInsideDirectory(resolvedInstallDir, resolvedExecutable, pathApi)) return null;

  try {
    if (!fsDep.statSync(resolvedExecutable).isFile()) return null;
  } catch {
    return null;
  }

  const title = typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : id;
  return {
    id: `ninogames:${id}`,
    externalId: id,
    title,
    kind: 'windows',
    path: resolvedExecutable,
    installDir: resolvedInstallDir,
    args: parseLaunchArgs(entry.launchArgs),
    cover: safeCover(entry.coverImage),
    description: '',
    source: 'NinoGames',
    ninogames: true,
  };
}

function normalizeLibrary(library, options = {}) {
  if (!isObject(library)) return [];
  return Object.entries(library)
    .map(([id, entry]) => normalizeEntry(id, entry, options))
    .filter(Boolean)
    .sort((a, b) => a.title.localeCompare(b.title, 'fr'));
}

function readLibraryFile(filePath, options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== 'win32') {
    return {
      supported: false,
      found: false,
      games: [],
      message: 'La bibliothèque NinoGames est disponible uniquement dans la version Windows de Plain OS.',
    };
  }

  if (typeof filePath !== 'string' || !filePath.trim()) {
    return {
      supported: true,
      found: false,
      games: [],
      message: 'Chemin de bibliothèque NinoGames manquant.',
    };
  }

  const fsDep = options.fs || fs;
  let raw;
  try {
    raw = JSON.parse(fsDep.readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return {
        supported: true,
        found: false,
        games: [],
        message: 'Bibliothèque NinoGames introuvable. Configure sudata.json dans Paramètres si NinoGames est en mode portable.',
      };
    }
    return {
      supported: true,
      found: true,
      games: [],
      message: 'Impossible de lire la bibliothèque NinoGames (sudata.json).',
    };
  }

  if (!isObject(raw) || !isObject(raw.library)) {
    return {
      supported: true,
      found: true,
      games: [],
      message: 'Le fichier sudata.json ne contient pas de bibliothèque NinoGames valide.',
    };
  }

  const installed = Object.values(raw.library).filter((entry) => isObject(entry) && entry.status === 'installed');
  const games = normalizeLibrary(raw.library, { ...options, fs: fsDep });
  const message = games.length
    ? ''
    : installed.length
      ? 'Aucun jeu NinoGames avec un exécutable Windows valide n’a été trouvé.'
      : 'Aucun jeu installé dans la bibliothèque NinoGames.';

  return { supported: true, found: true, games, message };
}

module.exports = {
  DATABASE_NAME,
  APP_DATA_FOLDER,
  defaultLibraryPath,
  normalizeEntry,
  normalizeLibrary,
  readLibraryFile,
  isInsideDirectory,
};
