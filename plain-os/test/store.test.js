'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const store = require('../lib/store');
const { tempDir } = require('./helpers');

test('ajout, lecture, modification, suppression', async () => {
  process.env.PLAIN_OS_DATA_DIR = tempDir();

  const added = await store.addGame({ title: '  Mon Jeu  ', kind: 'linux', path: '/usr/games/monjeu' });
  assert.ok(added.id);
  assert.equal(added.title, 'Mon Jeu');
  assert.deepEqual(added.args, []);

  const games = await store.listGames();
  assert.equal(games.length, 1);
  assert.equal(games[0].title, 'Mon Jeu');

  const fetched = await store.getGame(added.id);
  assert.equal(fetched.path, '/usr/games/monjeu');

  const updated = await store.updateGame(added.id, { title: 'Renommé', args: ['--fullscreen'] });
  assert.equal(updated.title, 'Renommé');
  assert.deepEqual(updated.args, ['--fullscreen']);

  await store.removeGame(added.id);
  assert.equal((await store.listGames()).length, 0);
});

test('persistance entre deux chargements', async () => {
  const dir = tempDir();
  process.env.PLAIN_OS_DATA_DIR = dir;
  await store.addGame({ title: 'Persistant', kind: 'appimage', path: '/tmp/jeu.AppImage' });

  // Nouveau « processus » : on relit le fichier au disque.
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'library.json'), 'utf8'));
  assert.equal(onDisk.games.length, 1);
  assert.equal(onDisk.version, store.SCHEMA_VERSION);

  const games = await store.listGames();
  assert.equal(games[0].title, 'Persistant');
});

test('la bibliothèque accepte un programme Windows .exe', async () => {
  process.env.PLAIN_OS_DATA_DIR = tempDir();
  const game = await store.addGame({ title: 'Application Windows', kind: 'windows', path: 'C:/Games/game.exe' });
  assert.equal(game.kind, 'windows');
  assert.equal(game.path, 'C:/Games/game.exe');
});

test('jeu invalide rejeté', async () => {
  process.env.PLAIN_OS_DATA_DIR = tempDir();
  await assert.rejects(
    () => store.addGame({ title: '', kind: 'linux', path: '/x' }),
    /Jeu invalide/
  );
  await assert.rejects(
    () => store.addGame({ title: 'X', kind: 'macos', path: '/x' }),
    /kind invalide/
  );
});

test('fichier corrompu → état sain recréé', async () => {
  const dir = tempDir();
  process.env.PLAIN_OS_DATA_DIR = dir;
  fs.writeFileSync(path.join(dir, 'library.json'), '{ pas du json', 'utf8');
  const data = await store.load();
  assert.deepEqual(data.games, []);
  assert.equal(data.version, store.SCHEMA_VERSION);
});

test('recordPlay horodate le lancement sans compter le temps inactif', async () => {
  process.env.PLAIN_OS_DATA_DIR = tempDir();
  const game = await store.addGame({ title: 'Temps', kind: 'linux', path: '/x' });
  const first = await store.recordPlay(game.id);
  assert.ok(first.lastPlayedAt);
  assert.equal(first.playtime, 0);

  // Un long délai entre deux lancements ne constitue pas du temps de jeu.
  await store.updateGame(game.id, { lastPlayedAt: Date.now() - 5 * 60 * 1000 });
  const second = await store.recordPlay(game.id);
  assert.equal(second.playtime, 0);

  const finished = await store.addPlaytime(game.id, 300.9);
  assert.equal(finished.playtime, 300);
});
