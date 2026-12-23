'use strict';
/**
 * scraper.js — scraping AnkerGames + SteamUnlocked et résolution du lien d'archive.
 * Ne modifie aucun jeu : il produit des listes d'objets { url, title, image, source }.
 */
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function fetchPage(url, extraHeaders = {}) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      ...extraHeaders,
    },
  });
  const body = await res.text();
  return { statusCode: res.status, body };
}

function decodeEntities(str) {
  return str
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .trim();
}

function parseAnkerGames(html) {
  const games = [];
  const parts = html.split('<div class="game-card');
  for (let i = 1; i < parts.length; i++) {
    const chunk = parts[i];
    const hrefM = chunk.match(/href="(https?:\/\/ankergames\.net\/game\/[^"]+)"/);
    const titleM = chunk.match(/<h3[^>]*>([^<]+)<\/h3>/);
    const imgM = chunk.match(/<img[^>]+src="([^"]+)"/);
    if (hrefM && titleM) {
      games.push({
        url: hrefM[1],
        title: decodeEntities(titleM[1].trim()),
        image: imgM ? imgM[1] : null,
        source: 'ankergames',
      });
    }
  }
  return games;
}

function parseSteamUnlocked(html) {
  const games = [];
  const parts = html.split('<div class="cover-item');
  for (let i = 1; i < parts.length; i++) {
    const chunk = parts[i];
    const hrefM = chunk.match(/href="(https?:\/\/steamunlocked\.org\/[^"]+)"/);
    const titleM = chunk.match(/cover-item-content__title">\s*([^<]+)/)
      || chunk.match(/<h2[^>]*>([\s\S]*?)<\/h2>/);
    const imgM = chunk.match(/src="(https:\/\/steamunlocked\.org\/wp-content\/uploads\/[^"]+)"/);
    if (hrefM && titleM) {
      const raw = decodeEntities(titleM[1].trim());
      const verM = raw.match(/^(.*?)\s*(\([^)]+\))\s*$/);
      games.push({
        url: hrefM[1],
        title: verM ? verM[1].trim() : raw,
        version: verM ? verM[2] : null,
        image: imgM ? imgM[1] : null,
        source: 'steamunlocked',
      });
    }
  }
  return games;
}

async function search(query, source = 'both') {
  const results = [];
  const q = encodeURIComponent(query);
  if (source === 'both' || source === 'ankergames') {
    try {
      const r = await fetchPage(`https://ankergames.net/?s=${q}`);
      if (r.statusCode === 200) results.push(...parseAnkerGames(r.body));
    } catch {}
  }
  if (source === 'both' || source === 'steamunlocked') {
    try {
      const r = await fetchPage(`https://steamunlocked.org/?s=${q}`);
      if (r.statusCode === 200) results.push(...parseSteamUnlocked(r.body));
    } catch {}
  }
  return results;
}

const DOWNLOAD_PATTERNS = [
  /https?:\/\/uploadhaven\.com\/download\/[a-f0-9]+/i,
  /https?:\/\/(?:bzzhr\.to|megadb\.net|datanodes\.to|gofile\.io)\/[^\s"']+/i,
  /https?:\/\/ankergames\.net\/download(?:-file)?\/[a-f0-9]+/i,
  /https?:\/\/[^\s"']+\.(?:zip|rar|7z)(?:\?[^\s"']*)?/i,
];

async function resolveDownloadUrl(pageUrl, html) {
  for (const re of DOWNLOAD_PATTERNS) {
    const m = html.match(re);
    if (m) return { ok: true, url: m[0] };
  }
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  for (const h of hrefs) {
    for (const re of DOWNLOAD_PATTERNS) {
      if (re.test(h)) return { ok: true, url: h };
    }
  }
  const tokenM = html.match(/\/download\/([a-zA-Z0-9]+)/);
  if (tokenM) {
    try {
      const r = await fetchPage(`https://ankergames.net/download/${tokenM[1]}`);
      for (const re of DOWNLOAD_PATTERNS) {
        const m = r.body.match(re);
        if (m) return { ok: true, url: m[0] };
      }
    } catch {}
  }
  return { ok: false, error: 'Aucun lien de téléchargement trouvé dans la page.' };
}

module.exports = { search, resolveDownloadUrl, fetchPage, parseAnkerGames, parseSteamUnlocked };
