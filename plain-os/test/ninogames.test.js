'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nino = require('../lib/ninogames');
const { serve, json } = require('./helpers');

test('releasePageUrl transforme un lien d’archive en page de release', () => {
  assert.equal(
    nino.releasePageUrl('https://github.com/summitrp/NinoGames/releases/download/v1.1.8/NinoGames-update.zip'),
    'https://github.com/summitrp/NinoGames/releases/tag/v1.1.8'
  );
  assert.equal(
    nino.releasePageUrl(null, 'nino-exe/ninogames'),
    'https://github.com/nino-exe/ninogames/releases'
  );
});

test('toPlainManifest convertit une liste simple', () => {
  const m = nino.toPlainManifest('Mes jeux', [
    { id: 'a', title: 'Jeu A', kind: 'appimage', url: 'https://example.org/a.AppImage' },
    { title: 'Jeu B', path: '/opt/b' },
  ]);
  assert.equal(m.games.length, 2);
  assert.equal(m.games[0].kind, 'appimage');
  assert.equal(m.games[1].kind, 'linux');
  assert.match(m.games[1].id, /^import-/);
});

test('fetchRepoVersion lit version.json', async () => {
  const { server, url } = await serve((req, res) =>
    json(res, { version: '1.1.8', notes: 'Corrections', url: 'https://example.org/v.zip' })
  );
  try {
    const v = await nino.fetchRepoVersion(nino.DEFAULT_REPO, { baseUrl: url });
    assert.equal(v.version, '1.1.8');
    assert.equal(v.notes, 'Corrections');
    assert.equal(v.repo, nino.DEFAULT_REPO);
    assert.equal(v.url, `https://github.com/${nino.DEFAULT_REPO}/releases`);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('fetchRepoVersion refuse un dépôt mal formé sans accès réseau', async () => {
  await assert.rejects(() => nino.fetchRepoVersion('https://example.org/repo'), /Dépôt GitHub invalide/);
});

test('fetchRepoVersion rejette un JSON invalide', async () => {
  const { server, url } = await serve((req, res) => json(res, { hello: 'world' }));
  try {
    await assert.rejects(() => nino.fetchRepoVersion(nino.DEFAULT_REPO, { baseUrl: url }), /invalide/);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
