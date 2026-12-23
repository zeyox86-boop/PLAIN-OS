'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const updater = require('../lib/updater');
const { tempDir, serve, json } = require('./helpers');

test('isVersionJson accepte uniquement une version stable major.minor.patch', () => {
  assert.equal(updater.isVersionJson({ version: '1.2.3' }), true);
  assert.equal(updater.isVersionJson({ version: '1.2.3-beta' }), false);
  assert.equal(updater.isVersionJson({ version: '1.2.3unexpected' }), false);
});

test('compareVersions', () => {
  assert.equal(updater.compareVersions('1.0.0', '1.0.0'), 0);
  assert.equal(updater.compareVersions('1.0.1', '1.0.0'), 1);
  assert.equal(updater.compareVersions('1.0.0', '1.0.1'), -1);
  assert.equal(updater.compareVersions('2.0.0', '1.9.9'), 1);
  assert.equal(updater.compareVersions('1.0', '1.0.0'), 0);
});

test('check détecte une mise à jour', async () => {
  const { server, url } = await serve((req, res) =>
    json(res, { version: '0.2.0', notes: 'Corrections', url: 'https://example.org/plain.zip' })
  );
  try {
    const r = await updater.check('0.1.0', url);
    assert.equal(r.updateAvailable, true);
    assert.equal(r.latest, '0.2.0');
    assert.equal(r.notes, 'Corrections');
    assert.equal(r.error, null);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('check sur version à jour', async () => {
  const { server, url } = await serve((req, res) => json(res, { version: '0.1.0', notes: '' }));
  try {
    const r = await updater.check('0.1.0', url);
    assert.equal(r.updateAvailable, false);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('check rapporte une erreur réseau sans planter', async () => {
  const r = await updater.check('0.1.0', 'http://127.0.0.1:1/version.json', { timeoutMs: 500 });
  assert.equal(r.updateAvailable, false);
  assert.ok(r.error);
});

test('downloadUpdate écrit le fichier et vérifie le SHA-256', async () => {
  const content = Buffer.from('archive de test');
  const sha = crypto.createHash('sha256').update(content).digest('hex');
  const { server, url } = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/zip' });
    res.end(content);
  });
  const dest = tempDir();
  try {
    const target = await updater.downloadUpdate(`${url}/fichier.zip`, dest, { sha256: sha });
    assert.ok(content.equals(fs.readFileSync(target)));
    assert.equal(target, path.join(dest, 'fichier.zip'));
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('downloadUpdate rejette un SHA-256 incorrect', async () => {
  const { server, url } = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/zip' });
    res.end('archive');
  });
  try {
    await assert.rejects(
      () => updater.downloadUpdate(url, tempDir(), { sha256: '0'.repeat(64) }),
      /SHA-256/
    );
  } finally {
    await new Promise((r) => server.close(r));
  }
});
