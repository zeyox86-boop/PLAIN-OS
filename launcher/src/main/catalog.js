const fs = require('fs');
const path = require('path');
const os = require('os');

const DATA_DIR = path.join(process.env.APPDATA || os.homedir(), 'PLAIN-CONSOLE');
const DATA_CATALOG = path.join(DATA_DIR, 'catalog.json');
const REPO_CATALOG = path.resolve(__dirname, '..', '..', '..', 'catalog', 'catalog.json');
const DATA_URI = 'file:///' + DATA_DIR.replace(/\\/g, '/');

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
  let file = null;
  try {
    if (fs.existsSync(DATA_CATALOG)) file = DATA_CATALOG;
    else if (fs.existsSync(REPO_CATALOG)) file = REPO_CATALOG;
  } catch (e) {}
  if (!file) return { scraped_at: null, count: 0, games: [], path: '' };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const games = (raw.games || []).map(normalize);
    return { scraped_at: raw.scraped_at || null, count: games.length, games, path: file };
  } catch (e) {
    return { scraped_at: null, count: 0, games: [], path: file, error: String(e) };
  }
}

module.exports = { load, normalize, DATA_DIR, DATA_CATALOG, REPO_CATALOG };
