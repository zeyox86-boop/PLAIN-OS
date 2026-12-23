'use strict';

/**
 * Listes publiques de fiches de jeux SteamRIP et AnkerGames.
 *
 * Ce module ne résout pas les liens de téléchargement : il ne lit que les
 * pages de listes, puis retourne des liens vers les fiches de chaque site.
 */

const fs = require('node:fs/promises');
const path = require('node:path');

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 10000;
const MAX_RESPONSE_BYTES = 12 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const ANKER_MAX_PAGES = 45;
const ANKER_FAILURE_STREAK_LIMIT = 4;
const ANKER_TOTAL_TIMEOUT_MS = 30000;

const SOURCES = Object.freeze({
  steamrip: Object.freeze({
    id: 'steamrip',
    label: 'SteamRIP',
    origin: 'https://steamrip.com',
    hosts: Object.freeze(['steamrip.com', 'www.steamrip.com']),
    listUrl: 'https://steamrip.com/games-list-page/',
    maxPages: 1,
  }),
  ankergames: Object.freeze({
    id: 'ankergames',
    label: 'AnkerGames',
    origin: 'https://ankergames.net',
    hosts: Object.freeze(['ankergames.net', 'www.ankergames.net']),
    listUrl: 'https://ankergames.net/games-list?page=',
    maxPages: ANKER_MAX_PAGES,
  }),
});

const memoryCache = new Map();

function decodeHtmlEntities(value) {
  const named = {
    amp: '&',
    apos: "'",
    copy: '©',
    gt: '>',
    hellip: '…',
    ldquo: '“',
    lsquo: '‘',
    lt: '<',
    mdash: '—',
    nbsp: ' ',
    ndash: '–',
    quot: '"',
    rdquo: '”',
    reg: '®',
    rsquo: '’',
    trade: '™',
  };

  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => codePoint(hex, 16))
    .replace(/&#(\d+);/g, (_match, decimal) => codePoint(decimal, 10))
    .replace(/&([a-z]+);/gi, (match, entity) => named[entity.toLowerCase()] || match);
}

function codePoint(value, radix) {
  const point = Number.parseInt(value, radix);
  if (!Number.isFinite(point) || point < 0 || point > 0x10ffff) return '\uFFFD';
  try {
    return String.fromCodePoint(point);
  } catch {
    return '\uFFFD';
  }
}

function attributeValue(attributes, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(attributes || '').match(
    new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
  );
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : null;
}

function plainText(html) {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function safeSourceUrl(sourceId, candidate, base) {
  const source = SOURCES[sourceId];
  if (!source || typeof candidate !== 'string' || !candidate.trim()) return null;
  try {
    const url = new URL(candidate.trim(), base || source.origin);
    if (
      url.protocol !== 'https:' ||
      !source.hosts.includes(url.hostname.toLowerCase()) ||
      url.port ||
      url.username ||
      url.password
    ) return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

function slugFromUrl(sourceId, pageUrl) {
  try {
    const url = new URL(pageUrl);
    if (sourceId === 'ankergames') {
      const match = url.pathname.match(/^\/game\/([a-z0-9-]+)\/?$/i);
      return match ? match[1].toLowerCase() : null;
    }
    const segments = url.pathname.split('/').filter(Boolean);
    const slug = segments[segments.length - 1] || '';
    return slug && /^[a-z0-9][a-z0-9-]*$/i.test(slug) ? slug.toLowerCase() : null;
  } catch {
    return null;
  }
}

function safeCoverUrl(sourceId, candidate, base) {
  if (!candidate) return null;
  const url = safeSourceUrl(sourceId, candidate, base);
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return /\.(?:jpe?g|png|webp)(?:$|\?)/i.test(`${parsed.pathname}${parsed.search}`) ? url : null;
  } catch {
    return null;
  }
}

function makeListingEntry(sourceId, data) {
  const source = SOURCES[sourceId];
  if (!source || !data || typeof data !== 'object') return null;
  const externalUrl = safeSourceUrl(sourceId, data.externalUrl || data.url);
  const slug = externalUrl && slugFromUrl(sourceId, externalUrl);
  const title = plainText(data.title);
  if (!externalUrl || !slug || !title) return null;

  const version = typeof data.version === 'string' && data.version.trim()
    ? plainText(data.version).slice(0, 100)
    : null;
  const cover = sourceId === 'ankergames'
    ? safeCoverUrl(sourceId, data.cover, externalUrl)
    : null;

  return {
    id: `${sourceId}:${slug}`,
    title: title.slice(0, 240),
    kind: 'external',
    url: null,
    path: null,
    externalUrl,
    cover,
    description: `Fiche listée par ${source.label}. Ce lien ouvre une page de jeu, pas un fichier à télécharger directement.`,
    source: source.label,
    version,
  };
}

function extractSteamRipVersionAndTitle(rawTitle) {
  let title = plainText(rawTitle);
  let version = null;
  const stripTrailingVersion = () => {
    const match = title.match(/\s*\(([^()]*)\)\s*$/);
    if (!match) return;
    version = match[1].trim() || version;
    title = title.slice(0, match.index).trim();
  };

  stripTrailingVersion();
  title = title.replace(/\s*Free\s+Download\b.*$/i, '').trim();
  if (!version) stripTrailingVersion();
  return { title, version };
}

/** Parse uniquement les éléments de liste A-Z SteamRIP, jamais leurs liens internes. */
function parseSteamRipList(html) {
  const games = new Map();
  const items = String(html || '').matchAll(/<li\b([^>]*)>([\s\S]*?)<\/li\s*>/gi);

  for (const item of items) {
    const className = attributeValue(item[1], 'class') || '';
    if (!className.split(/\s+/).includes('az-list-item')) continue;

    const anchor = item[2].match(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/i);
    if (!anchor) continue;
    const externalUrl = safeSourceUrl('steamrip', attributeValue(anchor[1], 'href'));
    if (!externalUrl) continue;

    const extracted = extractSteamRipVersionAndTitle(anchor[2]);
    const entry = makeListingEntry('steamrip', {
      externalUrl,
      title: extracted.title,
      version: extracted.version,
    });
    if (entry) games.set(entry.id, entry);
  }

  return sortGames(games.values());
}

function extractAnkerPosterMap(html) {
  const posters = new Map();
  const pattern = /https:\/\/ankergames\.net\/uploads\/poster\/[^"'<>\s]*?\/([a-z0-9-]+)-poster_[^"'<>\s/]+\.(?:jpe?g|png|webp)(?:\?[^"'<>\s]*)?/gi;
  for (const match of String(html || '').matchAll(pattern)) {
    const slug = match[1].toLowerCase();
    const url = safeCoverUrl('ankergames', decodeHtmlEntities(match[0]));
    if (url && !posters.has(slug)) posters.set(slug, url);
  }
  return posters;
}

/** Parse les liens /game/{slug} rendus sur une page paginée AnkerGames. */
function parseAnkerGamesPage(html) {
  const text = String(html || '');
  const posters = extractAnkerPosterMap(text);
  const games = new Map();

  for (const anchor of text.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const externalUrl = safeSourceUrl('ankergames', attributeValue(anchor[1], 'href'));
    const slug = externalUrl && slugFromUrl('ankergames', externalUrl);
    if (!slug) continue;

    const title = attributeValue(anchor[1], 'title') || anchor[2];
    const entry = makeListingEntry('ankergames', {
      externalUrl,
      title,
      cover: posters.get(slug) || null,
    });
    if (entry) games.set(entry.id, entry);
  }

  return sortGames(games.values());
}

function sortGames(games) {
  return Array.from(games).sort((a, b) => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' }));
}

function cacheKey(cacheFilePath, sourceId) {
  return cacheFilePath
    ? `${path.resolve(cacheFilePath)}:${sourceId}`
    : `memory:${sourceId}`;
}

function normalizeCachedGames(sourceId, games) {
  if (!Array.isArray(games)) return [];
  const normalized = new Map();
  for (const game of games) {
    if (!game || typeof game !== 'object') continue;
    const entry = makeListingEntry(sourceId, game);
    if (entry) normalized.set(entry.id, entry);
  }
  return sortGames(normalized.values());
}

async function readSourceCache(sourceId, cacheFilePath) {
  const key = cacheKey(cacheFilePath, sourceId);
  let cached = memoryCache.get(key) || null;
  if (cacheFilePath) {
    try {
      const raw = JSON.parse(await fs.readFile(cacheFilePath, 'utf8'));
      if (raw && raw.source === sourceId && Number.isFinite(raw.fetchedAt)) {
        const games = normalizeCachedGames(sourceId, raw.games);
        if (games.length && (!cached || raw.fetchedAt > cached.fetchedAt)) {
          cached = { source: sourceId, fetchedAt: raw.fetchedAt, games };
          memoryCache.set(key, cached);
        }
      }
    } catch {
      // Première utilisation, cache absent ou fichier illisible : le réseau prend le relais.
    }
  }
  if (cached) {
    const games = normalizeCachedGames(sourceId, cached.games);
    return games.length ? { ...cached, games } : null;
  }
  return null;
}

async function writeSourceCache(sourceId, cacheFilePath, record) {
  const key = cacheKey(cacheFilePath, sourceId);
  memoryCache.set(key, record);
  if (!cacheFilePath) return;
  const tempPath = `${cacheFilePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    await fs.mkdir(path.dirname(cacheFilePath), { recursive: true });
    await fs.writeFile(tempPath, JSON.stringify(record), 'utf8');
    await fs.rename(tempPath, cacheFilePath);
  } catch {
    await fs.rm(tempPath, { force: true }).catch(() => {});
    // Un souci d'écriture ne doit pas masquer une liste fraîchement récupérée.
  }
}

function createElectronNetFetch(netModule) {
  if (!netModule || typeof netModule.request !== 'function') {
    throw new TypeError('net.request indisponible dans cet environnement');
  }

  return (targetUrl, options = {}) => new Promise((resolve, reject) => {
    const signal = options.signal;
    const maxBytes = Number.isFinite(options.maxBytes) && options.maxBytes > 0
      ? options.maxBytes
      : MAX_RESPONSE_BYTES;
    let request = null;
    let settled = false;
    let redirectCount = 0;
    let currentUrl = String(targetUrl);

    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const settle = (callback, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback(value);
    };
    const makeAbortError = () => {
      const error = new Error('La requête réseau a été annulée');
      error.name = 'AbortError';
      return error;
    };
    const onAbort = () => {
      settle(reject, makeAbortError());
      try {
        request?.abort();
      } catch {
        // Le rejet ci-dessus reste prioritaire si Electron a déjà fermé la requête.
      }
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }

    try {
      request = netModule.request({
        url: currentUrl,
        method: options.method || 'GET',
        headers: options.headers || {},
        redirect: 'manual',
      });
    } catch (error) {
      settle(reject, error);
      return;
    }

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) {
        onAbort();
        return;
      }
    }

    request.on('redirect', (_statusCode, _method, redirectUrl) => {
      if (settled) return;
      if (redirectCount >= MAX_REDIRECTS) {
        settle(reject, new Error('Trop de redirections depuis la source'));
        try {
          request.abort();
        } catch {
          // Ignorer la fermeture d’une requête déjà annulée.
        }
        return;
      }
      const nextUrl = safeSourceUrl(options.sourceId, redirectUrl, currentUrl);
      if (!nextUrl) {
        settle(reject, new Error('Redirection vers un domaine non autorisé'));
        try {
          request.abort();
        } catch {
          // Ignorer la fermeture d’une requête déjà annulée.
        }
        return;
      }
      redirectCount += 1;
      currentUrl = nextUrl;
      try {
        request.followRedirect();
      } catch (error) {
        settle(reject, error);
      }
    });

    request.on('response', (incoming) => {
      if (settled) return;
      const status = Number(incoming.statusCode) || 0;
      const headers = new Map();
      for (const [name, rawValue] of Object.entries(incoming.headers || {})) {
        const value = Array.isArray(rawValue) ? rawValue.join(', ') : rawValue;
        headers.set(name.toLowerCase(), String(value));
      }
      const contentLength = Number(headers.get('content-length'));
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        settle(reject, new Error('La page source dépasse la taille maximale autorisée'));
        try {
          request.abort();
        } catch {
          // Ignorer la fermeture d’une réponse déjà terminée.
        }
        return;
      }

      const chunks = [];
      let byteLength = 0;
      incoming.on('data', (chunk) => {
        if (settled) return;
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        byteLength += buffer.length;
        if (byteLength > maxBytes) {
          settle(reject, new Error('La page source dépasse la taille maximale autorisée'));
          try {
            request.abort();
          } catch {
            // Ignorer la fermeture d’une réponse déjà terminée.
          }
          return;
        }
        chunks.push(buffer);
      });
      incoming.on('end', () => {
        if (settled) return;
        const body = Buffer.concat(chunks).toString('utf8');
        settle(resolve, {
          status,
          ok: status >= 200 && status < 300,
          headers: { get: (name) => headers.get(String(name).toLowerCase()) || null },
          text: async () => body,
        });
      });
      incoming.on('error', (error) => settle(reject, error));
    });

    request.on('error', (error) => {
      settle(reject, signal?.aborted ? makeAbortError() : error);
    });
    try {
      request.end();
    } catch (error) {
      settle(reject, error);
    }
  });
}

async function readResponseText(response, maxBytes) {
  const contentLength = Number(response.headers && response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error('La page source dépasse la taille maximale autorisée');
  }

  const body = response.body;
  if (!body || typeof body.getReader !== 'function') {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error('La page source dépasse la taille maximale autorisée');
    return text;
  }

  const reader = body.getReader();
  const chunks = [];
  let byteLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      byteLength += chunk.length;
      if (byteLength > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('La page source dépasse la taille maximale autorisée');
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock?.();
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchHtml(sourceId, targetUrl, options = {}) {
  const fetchImpl = options.fetch || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('fetch indisponible dans cet environnement');
  let url = safeSourceUrl(sourceId, targetUrl);
  if (!url) throw new Error('URL de liste source invalide');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || DEFAULT_TIMEOUT_MS);
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  const maxResponseBytes = options.maxResponseBytes || MAX_RESPONSE_BYTES;

  try {
    let response = null;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      response = await fetchImpl(url, {
        signal: controller.signal,
        redirect: 'manual',
        headers,
        maxBytes: maxResponseBytes,
        sourceId,
      });
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      const location = response.headers && response.headers.get('location');
      const nextUrl = location && safeSourceUrl(sourceId, location, url);
      if (!nextUrl) throw new Error('Redirection vers un domaine non autorisé');
      if (redirects === MAX_REDIRECTS) throw new Error('Trop de redirections depuis la source');
      url = nextUrl;
    }

    if (!response || !response.ok) {
      throw new Error(`HTTP ${response ? response.status : 'inconnu'} pour la liste ${SOURCES[sourceId].label}`);
    }
    return await readResponseText(response, maxResponseBytes);
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error(`Délai dépassé pour ${SOURCES[sourceId].label}`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSteamRipList(options = {}) {
  const html = await fetchHtml('steamrip', SOURCES.steamrip.listUrl, options);
  const games = parseSteamRipList(html);
  if (!games.length) throw new Error('Aucune fiche trouvée dans la liste SteamRIP');
  return { games, partial: false };
}

async function fetchAnkerGamesList(options = {}) {
  const games = new Map();
  let failureStreak = 0;
  let lastError = null;
  const maxPages = Number.isInteger(options.ankerMaxPages)
    ? Math.max(1, Math.min(ANKER_MAX_PAGES, options.ankerMaxPages))
    : ANKER_MAX_PAGES;
  const totalTimeoutMs = options.ankerTotalTimeoutMs || ANKER_TOTAL_TIMEOUT_MS;
  const deadline = Date.now() + totalTimeoutMs;

  for (let page = 1; page <= maxPages; page += 1) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      lastError = new Error('Délai global dépassé pour la liste AnkerGames');
      break;
    }
    let html;
    try {
      html = await fetchHtml('ankergames', `${SOURCES.ankergames.listUrl}${page}`, {
        ...options,
        timeoutMs: Math.min(options.timeoutMs || DEFAULT_TIMEOUT_MS, remainingMs),
      });
      failureStreak = 0;
    } catch (error) {
      lastError = error;
      failureStreak += 1;
      if (failureStreak >= ANKER_FAILURE_STREAK_LIMIT) {
        if (!games.size) throw error;
        return { games: sortGames(games.values()), partial: true, error: error.message };
      }
      continue;
    }

    const pageGames = parseAnkerGamesPage(html);
    if (!pageGames.length) {
      if (!games.size) throw new Error('Aucune fiche trouvée dans la liste AnkerGames');
      return {
        games: sortGames(games.values()),
        partial: Boolean(lastError),
        error: lastError ? lastError.message : null,
      };
    }
    for (const game of pageGames) {
      if (!games.has(game.id)) games.set(game.id, game);
    }
  }

  return {
    games: sortGames(games.values()),
    partial: Boolean(lastError),
    error: lastError ? lastError.message : null,
  };
}

function sourceSummary(sourceId, cacheRecord, options = {}) {
  const source = SOURCES[sourceId];
  const age = Math.max(0, options.now - cacheRecord.fetchedAt);
  return {
    id: sourceId,
    name: source.label,
    count: cacheRecord.games.length,
    cached: Boolean(options.cached),
    stale: Boolean(options.stale),
    partial: Boolean(options.partial),
    fetchedAt: new Date(cacheRecord.fetchedAt).toISOString(),
    ageMs: age,
    error: options.error || null,
  };
}

async function fetchOneSource(sourceId, options, now) {
  const source = SOURCES[sourceId];
  const cacheFilePath = options.cacheDir ? path.join(options.cacheDir, `${sourceId}.json`) : null;
  const cached = await readSourceCache(sourceId, cacheFilePath);
  const cacheAge = cached ? Math.max(0, now - cached.fetchedAt) : Infinity;

  if (!options.force && cached && cacheAge < (options.cacheTtlMs || CACHE_TTL_MS)) {
    return {
      summary: sourceSummary(sourceId, cached, { now, cached: true }),
      games: cached.games,
    };
  }

  try {
    const result = sourceId === 'steamrip'
      ? await fetchSteamRipList(options)
      : await fetchAnkerGamesList(options);
    if (!result.games.length) throw new Error(`La liste ${source.label} est vide`);

    if (result.partial && cached) {
      return {
        summary: sourceSummary(sourceId, cached, {
          now,
          cached: true,
          stale: true,
          error: result.error || 'La liste reçue est partielle; le cache précédent est conservé.',
        }),
        games: cached.games,
      };
    }

    const record = {
      source: sourceId,
      fetchedAt: now,
      games: result.games,
    };
    if (!result.partial) await writeSourceCache(sourceId, cacheFilePath, record);
    return {
      summary: sourceSummary(sourceId, record, {
        now,
        partial: result.partial,
        error: result.error,
      }),
      games: result.games,
    };
  } catch (error) {
    if (cached) {
      return {
        summary: sourceSummary(sourceId, cached, {
          now,
          cached: true,
          stale: true,
          error: error && error.message ? error.message : String(error),
        }),
        games: cached.games,
      };
    }
    return {
      summary: {
        id: sourceId,
        name: source.label,
        count: 0,
        cached: false,
        stale: false,
        partial: false,
        fetchedAt: null,
        ageMs: null,
        error: error && error.message ? error.message : String(error),
      },
      games: [],
    };
  }
}

/** Récupère les deux sources en parallèle et renvoie aussi leurs états/cache. */
async function fetchGameSources(options = {}) {
  const now = typeof options.now === 'function' ? options.now() : (options.now || Date.now());
  const [steamrip, ankergames] = await Promise.all([
    fetchOneSource('steamrip', options, now),
    fetchOneSource('ankergames', options, now),
  ]);
  const sources = {
    steamrip: steamrip.summary,
    ankergames: ankergames.summary,
  };
  const games = [...steamrip.games, ...ankergames.games];
  return {
    name: 'SteamRIP + AnkerGames',
    version: '1',
    updated: new Date(now).toISOString().slice(0, 10),
    sources,
    games,
  };
}

module.exports = {
  CACHE_TTL_MS,
  DEFAULT_TIMEOUT_MS,
  SOURCES,
  decodeHtmlEntities,
  safeSourceUrl,
  parseSteamRipList,
  parseAnkerGamesPage,
  createElectronNetFetch,
  fetchHtml,
  fetchSteamRipList,
  fetchAnkerGamesList,
  fetchGameSources,
};
