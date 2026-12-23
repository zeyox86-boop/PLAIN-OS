// language: JavaScript, file: launcher/src/main/catalog.js
const fs = require('node:fs');
const path = require('node:path');

async function load(dataDir) {
  const candidates = [
    path.join(dataDir, 'catalog.json'),
    path.resolve(__dirname, '..', '..', '..', 'catalog', 'catalog.json'),
    path.resolve(__dirname, '..', '..', 'catalog', 'catalog.json'),
  ];
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(p, 'utf-8'));
      if (data && Array.isArray(data.games)) {
        return {
          scraped_at: data.scraped_at || new Date().toISOString(),
          count: data.count || data.games.length,
          games: data.games.map(normalize),
          _source: p,
        };
      }
    } catch (e) { console.error('catalog load error', p, e.message); }
  }
  return { scraped_at: new Date().toISOString(), count: 0, games: [], _source: null };
}

function normalize(g) {
  const slug = g.slug || String(g.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return {
    title: g.title || 'Sans titre',
    slug,
    url: g.url || '',
    source: g.source || 'unknown',
    cover: g.cover || (Array.isArray(g.screenshots) && g.screenshots[0]) || '',
    screenshots: Array.isArray(g.screenshots) ? g.screenshots : [],
    trailer: g.trailer || null,
    description: g.description || '',
    details: {
      developer: '', publisher: '', release_date: '', genres: [],
      platform: 'PC', language: '', version: '', drm: '',
      ...(g.details || {}),
    },
    requirements: { minimum: {}, recommended: {}, ...(g.requirements || {}) },
    size: g.size || null,
    sizes: Array.isArray(g.sizes) ? g.sizes : (g.size ? [g.size] : []),
    downloads: Array.isArray(g.downloads) ? g.downloads : [],
  };
}

module.exports = { load };
