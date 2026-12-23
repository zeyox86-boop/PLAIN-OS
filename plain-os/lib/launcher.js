'use strict';
/**
 * launcher.js — construction et exécution des commandes de jeux.
 * kind "linux" : exécutable Linux
 * kind "appimage" : AppImage ; retombe sur --appimage-extract-and-run si FUSE absent
 * kind "windows" : .exe, seulement sur Windows
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function hasCommand(name, env = process.env, fsDep = fs) {
  const dirs = String(env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    try {
      if (fsDep.accessSync(path.join(dir, name), fsDep.constants.X_OK) === undefined) return true;
    } catch { /* ignorer */ }
  }
  return false;
}

function fuseAvailable(deps = {}) {
  const fsDep = deps.fs || fs;
  const env = deps.env || process.env;
  try {
    fsDep.accessSync('/dev/fuse', fsDep.constants ? fsDep.constants.F_OK : 0);
  } catch { return false; }
  return hasCommand('fusermount', env, fsDep) || hasCommand('fusermount3', env, fsDep);
}

function makeExecutable(filePath, deps = {}) {
  const fsDep = deps.fs || fs;
  try { fsDep.chmodSync(filePath, 0o755); return true; } catch { return false; }
}

function resolveCommand(game, opts = {}) {
  if (!game || typeof game.path !== 'string' || game.path.length === 0) {
    throw new Error('Jeu sans chemin exécutable');
  }
  const args = Array.isArray(game.args) ? game.args.map(String) : [];
  const cwd = path.dirname(path.resolve(game.path));
  const env = { ...process.env, ...(opts.env || {}) };

  if (game.kind === 'appimage') {
    const useExtract = opts.forceExtractAndRun === true || !fuseAvailable(opts.deps || {});
    return {
      cmd: game.path,
      args: useExtract ? ['--appimage-extract-and-run', ...args] : args,
      cwd, env, appimage: true, extractAndRun: useExtract,
    };
  }
  if (game.kind === 'linux' || game.kind === 'catalog') {
    return { cmd: game.path, args, cwd, env, appimage: false, extractAndRun: false };
  }
  if (game.kind === 'windows') {
    const platform = opts.platform || process.platform;
    if (platform !== 'win32') {
      throw new Error('Les exécutables Windows ne peuvent pas être lancés sur cette plateforme');
    }
    return { cmd: game.path, args, cwd, env, appimage: false, extractAndRun: false, windows: true };
  }
  throw new Error(`Type de jeu non pris en charge: ${game.kind}`);
}

function launch(game, opts = {}) {
  const resolved = resolveCommand(game, opts);
  if (resolved.appimage && resolved.extractAndRun) makeExecutable(game.path);
  const child = spawn(resolved.cmd, resolved.args, {
    cwd: resolved.cwd, env: resolved.env, detached: true, stdio: 'ignore',
  });
  child.unref();
  return { pid: child.pid, child, resolved };
}

module.exports = { resolveCommand, launch, fuseAvailable, makeExecutable, hasCommand };
