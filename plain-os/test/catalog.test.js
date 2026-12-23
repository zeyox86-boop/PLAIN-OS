'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const catalog = require('../lib/catalog');
const { tempDir, serve, json } = require('./helpers');

const VALID = {
  name: 'Catalogue de test',
  version: '3',
  games: [
    { id: 'jeu-1', title: 'Jeu Un', kind: 'appimage', url: 'https://example.org/jeu.AppImage', sha256: 'a'.repeat(64) },
    { id: 'jeu-2', title: 'Jeu Deux', kind: 'linux', path: '/opt/jeux/deux' },
  ],
};

test('validateManifest accepte un manifeste valide', () => {
  const v = catalog.validateManifest(VALID);
  assert.equal(v.ok, true);
  assert.equal(v.manifest.games.length, 2);
  assert.equal(v.manifest.games[0].kind, 'appimage');
  assert.equal(v.manifest.games[1].kind, 'linux');
});

test('validateManifest reconnaît les programmes Windows du build .exe', () => {
  const v = catalog.validateManifest({
    name: 'Windows',
    games: [{ id: 'win-game', title: 'Jeu Windows', kind: 'windows', path: 'C:/Games/game.exe' }],
  });
  assert.equal(v.ok, true);
  assert.equal(v.manifest.games[0].kind, 'windows');
});

test('validateManifest accepte une fiche externe HTTPS sans la traiter comme un fichier', () => {
  const v = catalog.validateManifest({
    name: 'Fiches externes',
    games: [{ id: 'listing-game', title: 'Jeu listé', kind: 'external', externalUrl: 'https://example.org/game' }],
  });
  assert.equal(v.ok, true);
  assert.equal(v.manifest.games[0].url, null);
  assert.equal(v.manifest.games[0].externalUrl, 'https://example.org/game');
});

test('validateManifest rejette les fiches externes HTTP ou avec identifiants URL', () => {
  for (const externalUrl of ['http://example.org/game', 'https://user:pass@example.org/game']) {
    const v = catalog.validateManifest({
      name: 'Fiches externes',
      games: [{ id: 'listing-game', title: 'Jeu listé', kind: 'external', externalUrl }],
    });
    assert.equal(v.ok, false);
    assert.match(v.errors.join(' '), /externalUrl/);
  }
});

test('validateManifest signale les erreurs', () => {
  const v = catalog.validateManifest({
    name: 'X',
    games: [{ id: '', title: '', kind: 'appimage' }, { id: 'ok', title: 'Ok', kind: 'linux', url: 'u', sha256: 'zz' }],
  });
  assert.equal(v.ok, false);
  assert.ok(v.errors.length >= 4, v.errors.join(' | '));
});

test('normalizeManifest accepte un tableau simple', () => {
  const v = catalog.normalizeManifest([{ id: 'a', title: 'A', kind: 'linux', path: '/a' }]);
  assert.equal(v.ok, true);
  assert.equal(v.manifest.games.length, 1);
});

test('fetchManifest depuis un serveur local', async () => {
  const { server, url } = await serve((req, res) => json(res, VALID));
  try {
    const m = await catalog.fetchManifest(url);
    assert.equal(m.name, 'Catalogue de test');
    assert.equal(m.games.length, 2);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('fetchManifest rejette un manifeste invalide', async () => {
  const { server, url } = await serve((req, res) => json(res, { name: 'vide', games: [] }));
  try {
    const m = await catalog.fetchManifest(url);
    assert.equal(m.games.length, 0);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('installFromUrl refuse les URL non HTTP(S)', async () => {
  await assert.rejects(
    () => catalog.installFromUrl({ id: 'x', title: 'X', kind: 'linux', url: 'file:///etc/passwd' }, tempDir()),
    /HTTP\(S\)/
  );
});

test('installFromUrl ne télécharge pas une fiche externe', async () => {
  await assert.rejects(
    () => catalog.installFromUrl({
      id: 'listing', title: 'Fiche externe', kind: 'external', externalUrl: 'https://example.org/game',
    }, tempDir()),
    /fiche externe/
  );
});

test('installFromUrl vérifie le SHA-256', async () => {
  const content = Buffer.from('#!/bin/sh\necho jeu\n');
  const sha = crypto.createHash('sha256').update(content).digest('hex');
  const { server, url } = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(content);
  });
  const dest = tempDir();
  try {
    const target = await catalog.installFromUrl(
      { id: 'j', title: 'Jeu', kind: 'appimage', url, sha256: sha },
      dest
    );
    assert.ok(content.equals(fs.readFileSync(target)));
    assert.match(target, /AppImage$/);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('installFromUrl rejette une empreinte invalide', async () => {
  const { server, url } = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end('données');
  });
  try {
    await assert.rejects(
      () =>
        catalog.installFromUrl(
          { id: 'j', title: 'Jeu', kind: 'linux', url, sha256: '0'.repeat(64) },
          tempDir()
        ),
      /SHA-256/
    );
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('toGame construit une entrée de bibliothèque', () => {
  const g = catalog.toGame({ id: 'x', title: 'X', kind: 'linux', cover: null, description: 'd', source: 'catalog' }, '/tmp/x');
  assert.equal(g.path, '/tmp/x');
  assert.equal(g.kind, 'linux');
  assert.equal(g.playtime, 0);
});
