'use strict';

/**
 * Détection et flux de lancement multijoueur de NinoGames, adaptés à Plain OS.
 * Le module ne télécharge ni jeux, ni mods, ni fichiers de serveur. Il ne
 * propose que les exécutables et marqueurs déjà présents sur le disque.
 */

const fs = require('fs');
const path = require('path');
const { mods: MOD_DEFINITIONS } = require('./multiplayermod.json');

const SUPPORTED_PLATFORM = 'win32';
const NOT_SUPPORTED_MESSAGE = 'Les exécutables multijoueur NinoGames sont des applications Windows. Plain OS ne fournit pas Wine/Proton : ce flux est disponible uniquement dans l’application Windows.';
const SKIP_DIRECTORIES = new Set([
  '$recycle.bin',
  '.git',
  'cache',
  'commonredist',
  'downloads',
  'redist',
  'redistributables',
  'temp',
  'tmp',
]);

function normalizeName(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isInsideDirectory(root, target, pathApi = path.win32) {
  const relative = pathApi.relative(pathApi.resolve(root), pathApi.resolve(target));
  const compared = pathApi.sep === '\\' ? relative.toLowerCase() : relative;
  return compared !== '..' && !compared.startsWith(`..${pathApi.sep}`) && !pathApi.isAbsolute(relative);
}

function expandEnvironmentPath(value, env = process.env, pathApi = path.win32, appDataPath = '') {
  if (typeof value !== 'string' || !value.trim()) return null;
  let expanded = value.replace(/%([^%]+)%/g, (_match, name) => {
    if (env[name]) return env[name];
    if (name.toUpperCase() === 'APPDATA' && appDataPath) return appDataPath;
    return '';
  });
  if (!expanded.trim()) return null;
  expanded = expanded.replace(/^~(?=$|[\\/])/, env.USERPROFILE || env.HOME || '');
  if (!pathApi.isAbsolute(expanded)) return null;
  return pathApi.resolve(expanded);
}

function fileExists(filePath, fsDep = fs) {
  if (typeof filePath !== 'string' || !filePath) return false;
  try {
    return fsDep.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function directoryExists(dirPath, fsDep = fs) {
  if (typeof dirPath !== 'string' || !dirPath) return false;
  try {
    return fsDep.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function readDirectory(dirPath, fsDep = fs) {
  try {
    return fsDep.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
}

function listFiles(root, { fs: fsDep = fs, path: pathApi = path.win32, maxDepth = 5 } = {}) {
  if (!directoryExists(root, fsDep)) return [];
  const files = [];
  const visited = new Set();

  function walk(dir, depth) {
    let canonical;
    try {
      canonical = pathApi.resolve(dir).toLowerCase();
    } catch {
      return;
    }
    if (visited.has(canonical)) return;
    visited.add(canonical);

    for (const entry of readDirectory(dir, fsDep)) {
      const fullPath = pathApi.join(dir, entry.name);
      if (entry.isFile()) {
        files.push(fullPath);
      } else if (
        entry.isDirectory() &&
        depth < maxDepth &&
        !SKIP_DIRECTORIES.has(entry.name.toLowerCase())
      ) {
        walk(fullPath, depth + 1);
      }
    }
  }

  walk(root, 0);
  return files;
}

function findFile(root, names, options = {}) {
  const fsDep = options.fs || fs;
  const pathApi = options.path || path.win32;
  const wanted = (Array.isArray(names) ? names : [names])
    .filter((name) => typeof name === 'string' && name.trim())
    .map((name) => name.replace(/\\/g, '/').split('/').filter(Boolean));
  if (!wanted.length || !directoryExists(root, fsDep)) return null;

  // Prefer exact relative paths (for example CoD4x's bin/cod4x_021 DLL), then
  // fall back to a case-insensitive basename scan for moved/legacy installs.
  for (const parts of wanted) {
    const exact = pathApi.resolve(root, ...parts);
    if (isInsideDirectory(root, exact, pathApi) && fileExists(exact, fsDep)) return exact;
  }

  const wantedNames = new Set(wanted.map((parts) => parts[parts.length - 1].toLowerCase()));
  const found = listFiles(root, { fs: fsDep, path: pathApi, maxDepth: options.maxDepth || 5 });
  for (const filePath of found) {
    if (wantedNames.has(pathApi.basename(filePath).toLowerCase())) return filePath;
  }
  return null;
}

function executableNames(hints) {
  return (Array.isArray(hints) ? hints : [])
    .filter((hint) => typeof hint === 'string' && hint.trim())
    .map((hint) => /\.exe$/i.test(hint) ? hint : `${hint}.exe`);
}

function findLibraryGame(gameTitle, games) {
  const target = normalizeName(gameTitle);
  if (!target || !Array.isArray(games)) return null;
  const candidates = games
    .filter((game) => isObject(game))
    .map((game) => ({
      game,
      title: normalizeName(game.title || game.externalId || game.id),
    }))
    .filter((candidate) => candidate.title);

  const exact = candidates.find((candidate) => candidate.title === target);
  if (exact) return exact.game;

  return candidates
    .filter((candidate) => candidate.title.includes(target) || target.includes(candidate.title))
    .sort((a, b) => Math.abs(a.title.length - target.length) - Math.abs(b.title.length - target.length))
    .map((candidate) => candidate.game)[0] || null;
}

function gameRoot(game, pathApi = path.win32) {
  if (!game) return null;
  const root = typeof game.installDir === 'string' && game.installDir.trim()
    ? game.installDir
    : typeof game.path === 'string' && game.path.trim()
      ? pathApi.dirname(game.path)
      : '';
  return root && pathApi.isAbsolute(root) ? pathApi.resolve(root) : null;
}

function findBaseGameExecutable(mod, root, deps) {
  const names = executableNames(mod.preferredGameExeNames?.length
    ? mod.preferredGameExeNames
    : mod.gameExeHints);
  return findFile(root, names, deps);
}

function findExternalModExecutable(mod, options) {
  const pathApi = options.path || path.win32;
  const env = options.env || process.env;
  const appDataPath = options.appDataPath || '';
  for (const candidate of (mod.externalDirs || [])) {
    const root = expandEnvironmentPath(candidate, env, pathApi, appDataPath);
    if (!root) continue;
    const exePath = findFile(root, executableNames(mod.modExeNames), options);
    if (exePath) return { exePath, root };
  }
  return null;
}

function resolveServerPath(mod, gameDir, options) {
  const pathApi = options.path || path.win32;
  const party = mod.party || {};
  if (!party.serverDir) return { serverDir: null, serverExePath: null };

  const serverDir = party.serverDir.includes('%')
    ? expandEnvironmentPath(party.serverDir, options.env || process.env, pathApi, options.appDataPath || '')
    : pathApi.resolve(gameDir, ...party.serverDir.split(/[\\/]/).filter(Boolean));
  if (!serverDir) return { serverDir: null, serverExePath: null };

  if (!party.serverDir.includes('%') && !isInsideDirectory(gameDir, serverDir, pathApi)) {
    return { serverDir: null, serverExePath: null };
  }
  const hints = party.serverExeHints?.length
    ? party.serverExeHints
    : party.serverExe
      ? [party.serverExe]
      : [];
  return {
    serverDir,
    serverExePath: findFile(serverDir, executableNames(hints), options),
  };
}

function describeMod(mod, options = {}) {
  const pathApi = options.path || path.win32;
  const fsDep = options.fs || fs;
  const games = options.games || [];
  const libraryGame = findLibraryGame(mod.gameTitle, games);
  const root = gameRoot(libraryGame, pathApi);
  const deps = { ...options, path: pathApi, fs: fsDep };
  const gameExePath = root ? findBaseGameExecutable(mod, root, deps) : null;
  const actualGameDir = gameExePath ? pathApi.dirname(gameExePath) : root;

  let exePath = null;
  let externalRoot = null;
  if (mod.id === 'gtac') {
    const external = findExternalModExecutable(mod, deps);
    if (external) {
      exePath = external.exePath;
      externalRoot = external.root;
    }
  } else if (mod.id === 'ragecoop') {
    exePath = gameExePath;
  } else if (root) {
    exePath = findFile(root, executableNames(mod.modExeNames), deps);
  }

  const missingMarker = root && mod.requiredFiles?.length
    ? mod.requiredFiles.find((marker) => !findFile(root, [marker], deps)) || null
    : null;
  const baseGameAvailable = Boolean(libraryGame && gameExePath);
  const modFilesAvailable = mod.id === 'gtac'
    ? Boolean(exePath)
    : mod.id === 'ragecoop'
      ? Boolean(exePath && !missingMarker)
      : Boolean(exePath && !missingMarker);
  const installed = baseGameAvailable && modFilesAvailable;

  const serverInfo = installed && (mod.party?.serverDir)
    ? resolveServerPath(mod, mod.id === 'gtac' ? (externalRoot || actualGameDir) : actualGameDir, deps)
    : { serverDir: null, serverExePath: null };
  const usesDedicatedServer = ['ragecoop', 'gtac'].includes(mod.id);
  const hostAvailable = installed && (!usesDedicatedServer || Boolean(serverInfo.serverExePath));

  let missingReason = '';
  if (!libraryGame) {
    missingReason = 'Jeu de base non détecté dans la bibliothèque NinoGames.';
  } else if (!gameExePath) {
    missingReason = 'Exécutable du jeu de base introuvable dans son dossier d’installation.';
  } else if (mod.id === 'gtac' && !exePath) {
    missingReason = 'Client GTA Connected non détecté dans son dossier local NinoGames.';
  } else if (missingMarker) {
    missingReason = `Fichier du mod absent : ${missingMarker}`;
  } else if (!exePath) {
    missingReason = 'Exécutable du mod non détecté dans le dossier du jeu.';
  }

  let hostMissingReason = '';
  if (installed && usesDedicatedServer && !serverInfo.serverExePath) {
    hostMissingReason = mod.id === 'ragecoop'
      ? 'Serveur RageCoop non détecté dans le dossier du jeu. Aucun serveur ne sera téléchargé.'
      : 'Serveur GTA Connected non détecté dans %APPDATA%\\NinoGames\\gtac-server. Aucun serveur ne sera téléchargé.';
  }

  return {
    id: mod.id,
    name: mod.name,
    tagline: mod.tagline,
    gameTitle: mod.gameTitle,
    supported: options.platform === SUPPORTED_PLATFORM,
    installed,
    launchAvailable: installed,
    joinAvailable: installed,
    hostAvailable,
    status: installed ? 'installed' : 'missing',
    missingReason,
    hostMissingReason,
    libraryGameId: libraryGame?.externalId || libraryGame?.id || null,
    libraryGameTitle: libraryGame?.title || null,
    gameDir: actualGameDir || root,
    gameExePath,
    exePath,
    serverDir: serverInfo.serverDir,
    serverExePath: serverInfo.serverExePath,
    party: mod.party || {},
  };
}

function detectInstalledMods(games, options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== SUPPORTED_PLATFORM) {
    return {
      supported: false,
      message: NOT_SUPPORTED_MESSAGE,
      mods: MOD_DEFINITIONS.map((mod) => ({
        id: mod.id,
        name: mod.name,
        tagline: mod.tagline,
        gameTitle: mod.gameTitle,
        supported: false,
        installed: false,
        launchAvailable: false,
        joinAvailable: false,
        hostAvailable: false,
        status: 'unsupported',
        missingReason: NOT_SUPPORTED_MESSAGE,
        hostMissingReason: NOT_SUPPORTED_MESSAGE,
        party: mod.party || {},
      })),
    };
  }

  const deps = {
    ...options,
    platform,
    fs: options.fs || fs,
    path: options.path || path.win32,
    env: options.env || process.env,
  };
  return {
    supported: true,
    message: '',
    mods: MOD_DEFINITIONS.map((mod) => describeMod(mod, { ...deps, games: games || [] })),
  };
}

function getDefinition(modId) {
  return MOD_DEFINITIONS.find((mod) => mod.id === modId) || null;
}

function replaceTemplate(template, values) {
  return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match
  );
}

function boundedInteger(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function buildHostPlan(modInfo, options = {}) {
  if (!modInfo || !modInfo.installed) throw new Error('Ce mod n’est pas détecté comme installé.');
  const definition = getDefinition(modInfo.id);
  if (!definition) throw new Error('Mod multijoueur inconnu.');
  const party = definition.party || {};
  const port = Number(party.port) || 28960;

  if (party.launchMode === 'devmap') {
    const selectedMap = String(options.map || party.defaultMap || '');
    const allowedMaps = Array.isArray(party.maps) ? party.maps : [];
    if (!allowedMaps.some((map) => map.id === selectedMap)) {
      throw new Error('Carte invalide pour ce mod.');
    }
    const timelimit = boundedInteger(options.timelimit, party.defaultTimelimit ?? 0, 0, 999);
    const scorelimit = boundedInteger(options.scorelimit, party.defaultScorelimit ?? 250, 0, 99999);
    const values = { ip: '10.244.244.1', port, map: selectedMap, timelimit, scorelimit };
    const args = (party.devmapArgs || []).map((arg) => replaceTemplate(arg, values));
    if (!args.length || args.some((arg) => /\{(?:ip|port|map|timelimit|scorelimit)\}/.test(arg))) {
      throw new Error('Configuration de lancement hôte incomplète.');
    }
    return {
      type: 'listen-server',
      exePath: modInfo.exePath,
      cwd: modInfo.gameDir,
      args,
      port,
      map: selectedMap,
      timelimit,
      scorelimit,
      hint: `Serveur local ouvert sur 10.244.244.1:${port}. Les joueurs peuvent rejoindre cette partie.`,
    };
  }

  if (['ragecoop', 'gtac'].includes(definition.id)) {
    if (!modInfo.hostAvailable || !modInfo.serverExePath) {
      throw new Error(modInfo.hostMissingReason || 'Le serveur dédié déjà installé est introuvable.');
    }
    return {
      type: 'dedicated-server',
      exePath: modInfo.serverExePath,
      cwd: modInfo.serverDir,
      args: [],
      port,
      clientExePath: definition.id === 'ragecoop' ? modInfo.gameExePath : modInfo.exePath,
      clientCwd: definition.id === 'ragecoop' ? modInfo.gameDir : path.win32.dirname(modInfo.exePath),
      clientArgs: definition.id === 'gtac'
        ? [replaceTemplate(party.connectTpl, { ip: '127.0.0.1', port })]
        : [],
      warmupMs: Number(party.hostWarmupMs || party.serverWarmupMs) || 6000,
      hint: party.hostHint || `Serveur démarré sur 10.244.244.1:${port}.`,
    };
  }

  throw new Error('Ce mod ne définit pas de mode hôte pris en charge.');
}

function buildJoinPlan(modInfo) {
  if (!modInfo || !modInfo.installed) throw new Error('Ce mod n’est pas détecté comme installé.');
  const definition = getDefinition(modInfo.id);
  if (!definition) throw new Error('Mod multijoueur inconnu.');
  const party = definition.party || {};
  const port = Number(party.port) || 28960;
  const values = { ip: '10.244.244.1', port };

  if (party.connectTpl) {
    return {
      type: 'uri',
      exePath: modInfo.exePath,
      cwd: path.win32.dirname(modInfo.exePath),
      args: [replaceTemplate(party.connectTpl, values)],
      port,
      hint: '',
    };
  }

  if (party.presetFile) {
    const pathApi = path.win32;
    const presetPath = pathApi.resolve(modInfo.gameDir, ...String(party.presetFile).split(/[\\/]/));
    if (!isInsideDirectory(modInfo.gameDir, presetPath, pathApi)) {
      throw new Error('Chemin de configuration du mod invalide.');
    }
    const address = replaceTemplate(party.presetValue || '{ip}:{port}', values);
    return {
      type: 'preset',
      exePath: modInfo.gameExePath,
      cwd: modInfo.gameDir,
      args: [],
      port,
      presetPath,
      presetRoot: party.presetRoot || 'Settings',
      presetField: party.presetField || 'LastServerAddress',
      presetValue: address,
      hint: party.joinHint || `Adresse préremplie : ${address}. Ouvrez le menu réseau du jeu pour vous connecter.`,
    };
  }

  const args = (party.joinArgs || ['+connect', '{ip}:{port}'])
    .map((arg) => replaceTemplate(arg, values));
  if (args.some((arg) => /\{(?:ip|port)\}/.test(arg))) throw new Error('Configuration de connexion incomplète.');
  return {
    type: 'arguments',
    exePath: modInfo.exePath,
    cwd: modInfo.gameDir,
    args,
    port,
    hint: `Connexion à 10.244.244.1:${port}.`,
  };
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function upsertXmlField(xml, field, value, root = 'Settings') {
  if (!/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(field) || !/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(root)) {
    throw new Error('Nom de champ XML invalide.');
  }
  const escaped = escapeXml(value);
  const tag = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const selfClosing = new RegExp(`<${tag}\\s*/>`, 'i');
  const complete = new RegExp(`<${tag}\\s*>[\\s\\S]*?<\\/${tag}\\s*>`, 'i');
  if (selfClosing.test(xml)) return xml.replace(selfClosing, `<${field}>${escaped}</${field}>`);
  if (complete.test(xml)) return xml.replace(complete, `<${field}>${escaped}</${field}>`);
  const endRoot = /<\/([A-Za-z_][A-Za-z0-9_.:-]*)>\s*$/.exec(xml);
  if (endRoot) {
    return xml.replace(endRoot[0], `  <${field}>${escaped}</${field}>\n</${endRoot[1]}>${endRoot[0].slice(endRoot[1].length + 3)}`);
  }
  return `<?xml version="1.0" encoding="utf-8"?>\n<${root}>\n  <${field}>${escaped}</${field}>\n</${root}>\n`;
}

function writeXmlFields(target, fields, root = 'Settings', fsDep = fs) {
  if (typeof target !== 'string' || !target) throw new Error('Chemin XML invalide.');
  fsDep.mkdirSync(path.win32.dirname(target), { recursive: true });
  let xml = '';
  try {
    xml = fsDep.readFileSync(target, 'utf8');
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error;
  }
  for (const [field, value] of Object.entries(fields || {})) {
    xml = upsertXmlField(xml, field, value, root);
  }
  fsDep.writeFileSync(target, xml, 'utf8');
  return xml;
}

function normalizeServerFields(party, input = {}) {
  const schema = party.hostFields || party.serverFields || [];
  const normalized = {};
  for (const rawDef of schema) {
    const def = typeof rawDef === 'string' ? { key: rawDef, type: 'number' } : rawDef;
    if (!def || typeof def.key !== 'string') continue;
    const hasValue = Object.prototype.hasOwnProperty.call(input, def.key);
    const raw = hasValue ? input[def.key] : def.default;
    if (def.type === 'bool') {
      normalized[def.key] = raw === true || raw === 1 ||
        (typeof raw === 'string' && /^(?:1|true|yes)$/i.test(raw.trim()));
      continue;
    }
    if (def.type === 'number') {
      const fallback = Number.isFinite(Number(def.default)) ? Number(def.default) : 0;
      const value = boundedInteger(raw, fallback, def.min ?? 0, def.max ?? 999999);
      normalized[def.key] = String(value);
    }
  }
  return normalized;
}

function buildRageCoopServerSettings(modInfo, input = {}) {
  const definition = getDefinition(modInfo?.id);
  if (!definition || definition.id !== 'ragecoop') throw new Error('Configuration RageCoop indisponible.');
  const party = definition.party || {};
  const settings = {};
  for (const [key, raw] of Object.entries(party.serverSettings || {})) {
    settings[key] = replaceTemplate(raw, { ip: '10.244.244.1', port: party.port || 4499 });
  }
  Object.assign(settings, normalizeServerFields(party, input));
  return settings;
}

function renderGtacServerXml(modInfo, input = {}) {
  const definition = getDefinition(modInfo?.id);
  if (!definition || definition.id !== 'gtac') throw new Error('Configuration GTA Connected indisponible.');
  const party = definition.party || {};
  const fields = normalizeServerFields(party, input);
  const values = {
    port: Number(party.port) || 22000,
    maxplayers: fields.maxplayers || '16',
  };
  if (typeof party.serverTpl !== 'string' || !party.serverTpl.trim()) {
    throw new Error('Modèle server.xml GTA Connected absent.');
  }
  return replaceTemplate(party.serverTpl, values);
}

module.exports = {
  SUPPORTED_PLATFORM,
  NOT_SUPPORTED_MESSAGE,
  MOD_DEFINITIONS,
  normalizeName,
  isInsideDirectory,
  expandEnvironmentPath,
  findFile,
  findLibraryGame,
  detectInstalledMods,
  getDefinition,
  buildHostPlan,
  buildJoinPlan,
  upsertXmlField,
  writeXmlFields,
  normalizeServerFields,
  buildRageCoopServerSettings,
  renderGtacServerXml,
};
