const fs = require('fs');
const path = require('path');
const os = require('os');

let electron = {};
try { electron = require('electron'); } catch (e) {}

const DATA_DIR = path.join(process.env.APPDATA || os.homedir(), 'PLAIN-CONSOLE');
const DATA_CATALOG = path.join(DATA_DIR, 'catalog.json');
const REPO_CATALOG = path.resolve(__dirname, '..', '..', '..', 'catalog', 'catalog.json');
const DEV_BUNDLED = path.resolve(__dirname, '..', '..', 'data', 'catalog.json');
const DATA_URI = 'file:///' + DATA_DIR.replace(/\\/g, '/');

function appPath() {
  try { return (electron.app && electron.app.getAppPath()) || ''; } catch (e) { return ''; }
}
function resourcesPath() {
  try { return process.resourcesPath || ''; } catch (e) { return ''; }
}

function candidates() {
  const out = [];
  const rp = resourcesPath();
  const ap = appPath();
  if (rp) {
    out.push(path.join(rp, 'catalog.json'));
    out.push(path.join(rp, 'data', 'catalog.json'));
    out.push(path.join(rp, 'app', 'data', 'catalog.json'));
    out.push(path.join(rp, 'app', 'catalog.json'));
  }
  if (ap) {
    out.push(path.join(ap, 'data', 'catalog.json'));
    out.push(path.join(ap, 'catalog.json'));
  }
  out.push(DEV_BUNDLED);
  out.push(REPO_CATALOG);
  out.push(DATA_CATALOG);
  return out.filter((v, i, a) => v && a.indexOf(v) === i);
}

function readGamesCount(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (j.games || []).length;
  } catch (e) {
    return -1;
  }
}

function normStr(v, def) {
  return (typeof v === 'string' && v.trim()) ? v.trim() : def;
}

function normalize(g, i) {
  const coverLocal = normStr(g.cover_local, '');
  return {
    id: normStr(g.slug, 'game-' + i),
    slug: normStr(g.slug, 'game-' + i),
    title: normStr(g.title, 'Sans titre'),
    url: normStr(g.url, ''),
    source: normStr(g.source, ''),
    cover: normStr(g.cover, ''),
    cover_local: coverLocal,
    cover_local_url: coverLocal ? DATA_URI + '/' + coverLocal.replace(/\\/g, '/') : '',
    screenshots: Array.isArray(g.screenshots) ? g.screenshots.filter(Boolean) : [],
    trailer: normStr(g.trailer, ''),
    description: normStr(g.description, ''),
    details: (g.details && typeof g.details === 'object') ? g.details : {},
    requirements: (g.requirements && typeof g.requirements === 'object') ? g.requirements : { minimum: {}, recommended: {} },
    size: normStr(g.size, ''),
    sizes: Array.isArray(g.sizes) ? g.sizes : [],
    downloads: Array.isArray(g.downloads) ? g.downloads : [],
  };
}

function load() {
  let best = null;
  let bestCount = -1;
  for (const f of candidates()) {
    const n = readGamesCount(f);
    if (n > bestCount) {
      bestCount = n;
      best = f;
    }
  }
  if (!best) {
    return { scraped_at: null, count: 0, games: [], path: '', tried: candidates() };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(best, 'utf8'));
    const games = (raw.games || []).map(normalize);
    return { scraped_at: raw.scraped_at || null, count: games.length, games, path: best };
  } catch (e) {
    return { scraped_at: null, count: 0, games: [], path: best, error: String(e) };
  }
}

module.exports = { load, normalize, candidates, DATA_DIR, DATA_CATALOG, REPO_CATALOG };
