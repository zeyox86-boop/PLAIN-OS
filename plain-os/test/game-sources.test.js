'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const gameSources = require('../lib/game-sources');
const { tempDir } = require('./helpers');

const STEAMRIP_HTML = `
  <ul>
    <li class="az-list-item"><a href="/the-test/">The Test Free Download (v1.2)</a></li>
    <li class="az-list-item"><a href="/another-game/">Another Game (v2.4) Free Download</a></li>
    <li class="other-item"><a href="https://steamrip.com/ignore/">Ignore this entry</a></li>
    <li class="az-list-item"><a href="https://downloads.example.org/file.zip">Reject an unrelated host</a></li>
  </ul>
`;

const ANKER_PAGE_ONE = `
  <img src="https://ankergames.net/uploads/poster/2026/test-game-poster_abc123.jpg">
  <a href="https://ankergames.net/game/test-game" title="Test &amp; Game">Open</a>
  <a href="https://ankergames.net/game/shared-title" title="Shared Title">Open</a>
  <a href="https://example.org/game/not-anker" title="Unrelated">Open</a>
`;

const ANKER_PAGE_TWO = `
  <a href="https://ankergames.net/game/shared-title" title="Shared Title, duplicate">Open</a>
  <a href="https://ankergames.net/game/second-game" title="Second Game">Open</a>
`;

function htmlResponse(html, status = 200, headers = {}) {
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  });
}

test('parseSteamRipList returns game-page links and extracts title and version', () => {
  const games = gameSources.parseSteamRipList(STEAMRIP_HTML);
  assert.equal(games.length, 2);
  const game = games.find((entry) => entry.id === 'steamrip:the-test');
  const alternateOrder = games.find((entry) => entry.id === 'steamrip:another-game');
  assert.ok(game);
  assert.ok(alternateOrder);
  assert.equal(game.title, 'The Test');
  assert.equal(game.version, 'v1.2');
  assert.equal(game.source, 'SteamRIP');
  assert.equal(game.kind, 'external');
  assert.equal(game.url, null);
  assert.equal(game.externalUrl, 'https://steamrip.com/the-test/');
  assert.match(game.description, /pas un fichier à télécharger directement/);
  assert.equal(alternateOrder.title, 'Another Game');
  assert.equal(alternateOrder.version, 'v2.4');
});

test('parseAnkerGamesPage returns only /game/ pages and pairs poster art by slug', () => {
  const games = gameSources.parseAnkerGamesPage(ANKER_PAGE_ONE);
  assert.equal(games.length, 2);
  const game = games.find((entry) => entry.id === 'ankergames:test-game');
  assert.ok(game);
  assert.equal(game.title, 'Test & Game');
  assert.equal(game.externalUrl, 'https://ankergames.net/game/test-game');
  assert.equal(game.cover, 'https://ankergames.net/uploads/poster/2026/test-game-poster_abc123.jpg');
  assert.equal(game.url, null);
  assert.equal(game.kind, 'external');
});

test('listing URLs reject insecure schemes, credentials, and hosts outside the requested sources', () => {
  assert.equal(gameSources.safeSourceUrl('steamrip', 'http://steamrip.com/game/'), null);
  assert.equal(gameSources.safeSourceUrl('steamrip', 'https://steamrip.com.evil.example/game/'), null);
  assert.equal(gameSources.safeSourceUrl('steamrip', 'https://steamrip.com:8443/game/'), null);
  assert.equal(gameSources.safeSourceUrl('ankergames', 'https://user@ankergames.net/game/a'), null);
  assert.equal(gameSources.safeSourceUrl('ankergames', '/game/a'), 'https://ankergames.net/game/a');
});

test('fetchAnkerGamesList walks pages, deduplicates entries, and never returns file URLs', async () => {
  const requested = [];
  const games = await gameSources.fetchAnkerGamesList({
    ankerMaxPages: 2,
    fetch: async (url) => {
      requested.push(url);
      return htmlResponse(url.endsWith('page=1') ? ANKER_PAGE_ONE : ANKER_PAGE_TWO);
    },
  });

  assert.equal(requested.length, 2);
  assert.deepEqual(requested, [
    'https://ankergames.net/games-list?page=1',
    'https://ankergames.net/games-list?page=2',
  ]);
  assert.equal(games.partial, false);
  assert.equal(games.games.length, 3);
  assert.ok(games.games.every((entry) => entry.kind === 'external' && entry.url === null));
  assert.ok(games.games.every((entry) => new URL(entry.externalUrl).pathname.startsWith('/game/')));
  assert.equal(games.games.find((entry) => entry.id === 'ankergames:shared-title').title, 'Shared Title');
});

test('fetchGameSources caches each list and serves stale results when a refresh fails', async () => {
  const cacheDir = path.join(tempDir(), 'cache');
  let calls = 0;
  const firstFetch = async (url) => {
    calls += 1;
    if (url.includes('steamrip.com')) return htmlResponse(STEAMRIP_HTML);
    return htmlResponse(ANKER_PAGE_ONE);
  };
  const first = await gameSources.fetchGameSources({
    cacheDir,
    now: 1_800_000_000_000,
    ankerMaxPages: 1,
    fetch: firstFetch,
  });

  assert.equal(first.games.length, 4);
  assert.equal(first.sources.steamrip.cached, false);
  assert.equal(first.sources.ankergames.cached, false);
  assert.equal(calls, 2);
  assert.ok(first.games.every((entry) => entry.kind === 'external' && entry.url === null));
  assert.ok((await fs.readdir(cacheDir)).includes('steamrip.json'));
  assert.ok((await fs.readdir(cacheDir)).includes('ankergames.json'));

  const second = await gameSources.fetchGameSources({
    cacheDir,
    now: 1_800_000_001_000,
    ankerMaxPages: 1,
    fetch: async () => {
      throw new Error('offline');
    },
  });
  assert.equal(second.games.length, 4);
  assert.equal(second.sources.steamrip.cached, true);
  assert.equal(second.sources.ankergames.cached, true);
  assert.equal(calls, 2, 'un cache frais ne doit pas déclencher de requête réseau');

  const forced = await gameSources.fetchGameSources({
    cacheDir,
    force: true,
    now: 1_800_000_002_000,
    ankerMaxPages: 1,
    fetch: async () => {
      throw new Error('offline');
    },
  });
  assert.equal(forced.games.length, 4);
  assert.equal(forced.sources.steamrip.stale, true);
  assert.equal(forced.sources.ankergames.stale, true);
  assert.match(forced.sources.steamrip.error, /offline/);
});

test('fetchHtml refuses a redirect outside the source allowlist', async () => {
  await assert.rejects(
    () => gameSources.fetchHtml('steamrip', 'https://steamrip.com/games-list-page/', {
      fetch: async () => new Response(null, {
        status: 302,
        headers: { location: 'https://example.org/elsewhere' },
      }),
    }),
    /domaine non autorisé/
  );
});

test('fetchHtml uses Electron net.request with the same browser headers as NinoGames', async () => {
  const body = '<li class="az-list-item"><a href="/sample-game/">Sample Game</a></li>';
  const calls = [];
  const netModule = {
    request(options) {
      calls.push(options);
      const request = new EventEmitter();
      request.abort = () => {};
      request.end = () => {
        const incoming = new EventEmitter();
        incoming.statusCode = 200;
        incoming.headers = {
          'content-length': String(Buffer.byteLength(body)),
          'content-type': 'text/html; charset=utf-8',
        };
        process.nextTick(() => {
          request.emit('response', incoming);
          incoming.emit('data', Buffer.from(body));
          incoming.emit('end');
        });
      };
      return request;
    },
  };
  const electronFetch = gameSources.createElectronNetFetch(netModule);
  const html = await gameSources.fetchHtml(
    'steamrip',
    'https://steamrip.com/games-list-page/',
    { fetch: electronFetch, timeoutMs: 1000 }
  );

  assert.equal(html, body);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://steamrip.com/games-list-page/');
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].redirect, 'manual');
  assert.match(calls[0].headers['User-Agent'], /Chrome\/124/);
  assert.equal(calls[0].headers['Accept-Language'], 'en-US,en;q=0.9');
});

test('Electron net fetch rejects redirects outside the selected game source', async () => {
  let aborted = false;
  let followed = false;
  const netModule = {
    request() {
      const request = new EventEmitter();
      request.abort = () => { aborted = true; };
      request.followRedirect = () => { followed = true; };
      request.end = () => {
        process.nextTick(() => request.emit(
          'redirect',
          302,
          'GET',
          'https://example.org/elsewhere',
          {}
        ));
      };
      return request;
    },
  };

  await assert.rejects(
    () => gameSources.fetchHtml('steamrip', 'https://steamrip.com/games-list-page/', {
      fetch: gameSources.createElectronNetFetch(netModule),
      timeoutMs: 1000,
    }),
    /domaine non autorisé/
  );
  assert.equal(aborted, true);
  assert.equal(followed, false);
});

test('Electron net fetch enforces response limits and aborts cancelled requests', async () => {
  let sizeLimitRequestAborted = false;
  const oversizedBody = 'too large';
  const sizeLimitedNet = {
    request() {
      const request = new EventEmitter();
      request.abort = () => { sizeLimitRequestAborted = true; };
      request.end = () => {
        const incoming = new EventEmitter();
        incoming.statusCode = 200;
        incoming.headers = { 'content-length': String(Buffer.byteLength(oversizedBody)) };
        process.nextTick(() => request.emit('response', incoming));
      };
      return request;
    },
  };
  const sizeLimitedFetch = gameSources.createElectronNetFetch(sizeLimitedNet);
  await assert.rejects(
    () => gameSources.fetchHtml('steamrip', 'https://steamrip.com/games-list-page/', {
      fetch: sizeLimitedFetch,
      maxResponseBytes: 4,
      timeoutMs: 1000,
    }),
    /taille maximale autorisée/
  );
  assert.equal(sizeLimitRequestAborted, true);

  let cancelledRequestAborted = false;
  const cancellableNet = {
    request() {
      const request = new EventEmitter();
      request.abort = () => { cancelledRequestAborted = true; };
      request.end = () => {};
      return request;
    },
  };
  const controller = new AbortController();
  const pending = gameSources.createElectronNetFetch(cancellableNet)(
    'https://steamrip.com/games-list-page/',
    { signal: controller.signal }
  );
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(cancelledRequestAborted, true);
});
