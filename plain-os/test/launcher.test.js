'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const launcher = require('../lib/launcher');

/** Faux fs pour piloter la détection FUSE et des commandes. */
function fakeFs({ fuse = true, fusermount = true } = {}) {
  return {
    constants: { F_OK: 0, X_OK: 1 },
    accessSync(p) {
      if (p === '/dev/fuse' && fuse) return undefined;
      if (/[\\/]fusermount3?$/.test(p) && fusermount) return undefined;
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    },
    chmodSync() {},
  };
}

const ENV = { PATH: '/bin' };

test('programme Linux : commande directe', () => {
  const r = launcher.resolveCommand(
    { kind: 'linux', path: '/usr/games/jeu', args: ['--windowed'] },
    { deps: { fs: fakeFs(), env: ENV } }
  );
  assert.equal(r.cmd, '/usr/games/jeu');
  assert.deepEqual(r.args, ['--windowed']);
  assert.equal(r.appimage, false);
  assert.equal(r.extractAndRun, false);
});

test('AppImage avec FUSE : exécution directe', () => {
  const r = launcher.resolveCommand(
    { kind: 'appimage', path: '/tmp/jeu.AppImage' },
    { deps: { fs: fakeFs({ fuse: true, fusermount: true }), env: ENV } }
  );
  assert.deepEqual(r.args, []);
  assert.equal(r.extractAndRun, false);
});

test('AppImage sans FUSE : --appimage-extract-and-run', () => {
  const r = launcher.resolveCommand(
    { kind: 'appimage', path: '/tmp/jeu.AppImage', args: ['--foo'] },
    { deps: { fs: fakeFs({ fuse: false }), env: ENV } }
  );
  assert.deepEqual(r.args, ['--appimage-extract-and-run', '--foo']);
  assert.equal(r.extractAndRun, true);
});

test('AppImage : forceExtractAndRun prioritaire', () => {
  const r = launcher.resolveCommand(
    { kind: 'appimage', path: '/tmp/jeu.AppImage' },
    { forceExtractAndRun: true, deps: { fs: fakeFs(), env: ENV } }
  );
  assert.deepEqual(r.args, ['--appimage-extract-and-run']);
});

test('Windows .exe : commande directe uniquement sur win32', () => {
  const r = launcher.resolveCommand(
    { kind: 'windows', path: '/games/plain.exe', args: ['--fullscreen'] },
    { platform: 'win32', env: ENV }
  );
  assert.equal(r.cmd, '/games/plain.exe');
  assert.deepEqual(r.args, ['--fullscreen']);
  assert.equal(r.windows, true);
  assert.throws(
    () => launcher.resolveCommand({ kind: 'windows', path: '/games/plain.exe' }, { platform: 'linux' }),
    /ne peuvent pas être lancés/
  );
});

test('chemin manquant refusé', () => {
  assert.throws(() => launcher.resolveCommand({ kind: 'linux', path: '' }), /sans chemin/);
});

test('launch détache le processus', () => {
  const calls = [];
  const fakeSpawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return { pid: 4242, unref() {} };
  };
  const { pid, resolved } = launcher.launch(
    { kind: 'linux', path: '/usr/games/jeu', args: [] },
    { spawn: fakeSpawn, deps: { fs: fakeFs(), env: ENV } }
  );
  assert.equal(pid, 4242);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, '/usr/games/jeu');
  assert.equal(calls[0].opts.detached, true);
  assert.equal(resolved.appimage, false);
});

test('makeExecutable rend le fichier exécutable', () => {
  const fs = fakeFs();
  let mode = null;
  fs.chmodSync = (_p, m) => {
    mode = m;
  };
  assert.equal(launcher.makeExecutable('/tmp/x', { fs }), true);
  assert.equal(mode, 0o755);
});
