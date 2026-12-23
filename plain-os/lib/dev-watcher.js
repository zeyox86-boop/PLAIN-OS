'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Observe les fichiers sources uniquement en développement.
 * Les changements du rendu déclenchent un rechargement; main.js et lib/*.js
 * nécessitent un redémarrage du processus Electron.
 */
function watchDevelopmentFiles(rootDir, options = {}) {
  const watch = options.watch || fs.watch;
  const onRendererChange = options.onRendererChange || (() => {});
  const onRuntimeChange = options.onRuntimeChange || (() => {});
  const onError = options.onError || (() => {});
  const watchers = [];
  let closed = false;

  const reportError = (error) => {
    try {
      onError(error);
    } catch {
      // Une erreur de journalisation ne doit pas interrompre la surveillance.
    }
  };

  const watchDirectory = (relativeDirectory, classify) => {
    const directory = path.join(rootDir, relativeDirectory);
    try {
      const watcher = watch(directory, { persistent: false }, (_eventType, filename) => {
        if (closed || filename === null || filename === undefined) return;
        const name = String(filename);
        const kind = classify(name);
        if (!kind) return;

        const changedPath = path.relative(rootDir, path.join(directory, name));
        try {
          (kind === 'renderer' ? onRendererChange : onRuntimeChange)(changedPath);
        } catch (error) {
          reportError(error);
        }
      });
      watchers.push(watcher);
      if (watcher && typeof watcher.on === 'function') watcher.on('error', reportError);
    } catch (error) {
      reportError(error);
    }
  };

  watchDirectory('.', (name) => {
    if (name === 'main.js') return 'runtime';
    if (name === 'preload.js') return 'renderer';
    return null;
  });
  watchDirectory('lib', (name) => {
    if (name === 'gamepad.js') return 'renderer';
    return name.endsWith('.js') ? 'runtime' : null;
  });
  watchDirectory('renderer', (name) =>
    ['index.html', 'renderer.js', 'styles.css'].includes(name) ? 'renderer' : null
  );
  watchDirectory(path.join('renderer', 'assets'), () => 'renderer');

  return {
    close() {
      if (closed) return;
      closed = true;
      for (const watcher of watchers) {
        try {
          watcher.close();
        } catch {
          // Le watcher peut déjà être fermé par le système.
        }
      }
      watchers.length = 0;
    },
  };
}

module.exports = { watchDevelopmentFiles };
