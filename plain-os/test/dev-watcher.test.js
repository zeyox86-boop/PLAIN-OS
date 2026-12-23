'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const { watchDevelopmentFiles } = require('../lib/dev-watcher');
const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

test('watchDevelopmentFiles reloads renderer sources and restarts for runtime sources', () => {
  const rootDir = path.join(path.sep, 'project', 'plain-os');
  const watched = [];
  const rendererChanges = [];
  const runtimeChanges = [];
  const fakeWatch = (directory, options, listener) => {
    const watcher = new EventEmitter();
    watcher.close = () => { watcher.closed = true; };
    watched.push({ directory, options, listener, watcher });
    return watcher;
  };

  const subscription = watchDevelopmentFiles(rootDir, {
    watch: fakeWatch,
    onRendererChange: (file) => rendererChanges.push(file),
    onRuntimeChange: (file) => runtimeChanges.push(file),
  });
  const emit = (relativeDirectory, filename) => {
    const directory = path.join(rootDir, relativeDirectory);
    const entry = watched.find((item) => item.directory === directory);
    assert.ok(entry, `watcher registered for ${relativeDirectory}`);
    entry.listener('change', filename);
  };

  emit('renderer', 'styles.css');
  emit('renderer', 'index.html');
  emit('.', 'preload.js');
  emit('lib', 'gamepad.js');
  emit('renderer/assets', 'logo-mark.png');
  emit('.', 'main.js');
  emit('lib', 'store.js');
  emit('.', 'README.md');
  emit('renderer', null);

  assert.deepEqual(rendererChanges, [
    path.join('renderer', 'styles.css'),
    path.join('renderer', 'index.html'),
    'preload.js',
    path.join('lib', 'gamepad.js'),
    path.join('renderer', 'assets', 'logo-mark.png'),
  ]);
  assert.deepEqual(runtimeChanges, [
    'main.js',
    path.join('lib', 'store.js'),
  ]);

  subscription.close();
  assert.ok(watched.every((entry) => entry.watcher.closed));
  emit('renderer', 'renderer.js');
  assert.equal(rendererChanges.length, 5, 'closed watchers ignore later events');
});

test('Electron active le rechargement à chaud uniquement hors des builds packagés', () => {
  assert.match(main, /function startDevelopmentWatcher\(\)[\s\S]*?if \(app\.isPackaged \|\| developmentWatcher\) return;/);
  assert.match(main, /DEVELOPMENT_UPDATE_DEBOUNCE_MS = 250/);
  assert.match(main, /contents\.reloadIgnoringCache\(\)/);
  assert.match(main, /app\.relaunch\(\);\s*app\.exit\(0\)/);
  assert.match(main, /createWindow\(\);\s*startDevelopmentWatcher\(\);/);
});
