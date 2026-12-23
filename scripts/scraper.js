// language: JavaScript, file: scripts/scraper.js, target: Node.js 18+
const puppeteer = require('puppeteer');
const axios = require('axios');
const fs = require('fs-extra');
const path = require('path');
const { URL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const CATALOG_DIR = path.join(ROOT, 'catalog');
const DOWNLOAD_DIR = path.join(ROOT, 'downloads');
const CATALOG_FILE = path.join(CATALOG_DIR, 'games.json');

const SITES = [
  { name: 'AnkerGames', listUrl: 'https://ankergames.net/games-list' },
  { name: 'SteamRIP', listUrl: 'https://steamrip.com/' },
];

const FILE_HOSTS = [
  '1fichier.com', 'mega.nz', 'drive.google.com', 'pixeldrain.com',
  'mediafire.com', 'gofile.io', 'qiwi.gg', 'buzzheavier.com',
  'workupload.com', 'datanodes.to', 'krakenfiles.com',
];

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (min = 800, max = 2200) => delay(min + Math.random() * (max - min));

function slugify(str) {
  return str.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

async function makeBrowser() {
  return puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });
}

// ---------------------------------------------------------
// 1. SCRAPING COMPLET
// ---------------------------------------------------------
async function scrapeAnkerGames(browser) {
  console.log('\n[AnkerGames] Collecte du catalogue...');
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 900 });
  await page.goto(SITES[0].listUrl, { waitUntil: 'networkidle2', timeout: 60000 });
  await delay(3000);

  let prevHeight = 0;
  let stagnant = 0;
  for (let i = 0; i < 200; i++) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await delay(1800);
    const h = await page.evaluate(() => document.body.scrollHeight);
    if (h === prevHeight) {
      if (++stagnant >= 3) break;
    } else stagnant = 0;
    prevHeight = h;
  }

  const games = await page.evaluate(() => {
    const seen = new Set();
    const out = [];
    document.querySelectorAll('a[href*="/game/"]').forEach((a) => {
      const href = a.getAttribute('href') || '';
      if (!href.includes('/game/')) return;
      const abs = href.startsWith('http') ? href : 'https://ankergames.net' + (href.startsWith('/') ? '' : '/') + href;
      if (seen.has(abs)) return;
      seen.add(abs);

      const titleEl = a.querySelector('h2, h3, .title, .game-title');
      let title = titleEl ? titleEl.innerText.trim() : (a.innerText || '').split('\n')[0].trim();
      if (title) out.push({ title, url: abs });
    });
    return out;
  });

  await page.close();
  console.log(`[AnkerGames] ${games.length} jeux trouvés.`);
  return games.map((g) => ({ ...g, source: 'AnkerGames' }));
}

async function scrapeSteamRIP(browser) {
  console.log('\n[SteamRIP] Collecte du catalogue...');
  const page = await browser.newPage();
  const collected = [];
  let current = 1;
  const seen = new Set();

  while (current <= 200) {
    const url = current === 1 ? SITES[1].listUrl : `https://steamrip.com/page/${current}/`;
    console.log(`  -> page ${current}`);
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await delay(1500);

      const batch = await page.evaluate(() => {
        const results = [];
        document.querySelectorAll('article, .post, .game-card, .entry').forEach((art) => {
          const linkEl = art.querySelector('h2 a, h3 a, .entry-title a, a.title');
          if (!linkEl) return;
          const href = linkEl.href;
          if (!href || href.includes('/category/') || href.includes('/tag/')) return;
          results.push({ title: linkEl.innerText.trim(), url: href });
        });
        return results;
      });

      if (batch.length === 0) break;
      let added = 0;
      for (const g of batch) {
        if (seen.has(g.url)) continue;
        seen.add(g.url);
        collected.push({ ...g, source: 'SteamRIP' });
        added++;
      }
      if (added === 0) break;

      const hasNext = await page.evaluate(() => {
        const btn = document.querySelector('a.next, .pagination .next, .nav-links .next');
        return !!btn && !btn.classList.contains('disabled');
      });
      if (!hasNext) break;
      current++;
    } catch (err) {
      console.error(`  !! page ${current} échec: ${err.message}`);
      break;
    }
  }

  await page.close();
  console.log(`[SteamRIP] ${collected.length} jeux trouvés.`);
  return collected;
}

// ---------------------------------------------------------
// 2. EXTRACTION ET TÉLÉCHARGEMENT (MODE SINGLE)
// ---------------------------------------------------------
async function extractMetadataAndLink(url) {
  let browser;
  try {
    const parsedUrl = new URL(url);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error('URL invalide');

    browser = await makeBrowser();
    const page = await browser.newPage();
    await page.setViewport({ width: 1366, height: 900 });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await delay(2000);

    const data = await page.evaluate((hosts) => {
      const getMeta = (sels) => {
        for (const s of sels) {
          const el = document.querySelector(s);
          const v = el?.content || el?.textContent;
          if (v?.trim()) return v.trim();
        }
        return null;
      };
      const title = getMeta(['meta[property="og:title"]', 'meta[name="twitter:title"]']) || document.title || 'Jeu sans titre';
      const dlLinks = [];
      document.querySelectorAll('a[href]').forEach((a) => {
        const href = a.href;
        if (hosts.some((h) => href.includes(h))) dlLinks.push(href);
      });
      return { title, dlLinks };
    }, FILE_HOSTS);

    return { success: true, title: data.title, pageUrl: page.url(), download_url: data.dlLinks[0] || null };
  } catch (error) {
    return { success: false, error: error.message };
  } finally {
    if (browser) await browser.close();
  }
}

async function downloadFile(url, destPath) {
  console.log(`  >>> DL: ${url}`);
  const writer = fs.createWriteStream(destPath);
  const response = await axios({
    method: 'GET', url, responseType: 'stream', maxRedirects: 10, timeout: 60000,
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
  });
  response.data.pipe(writer);
  return new Promise((resolve, reject) => {
    writer.on('finish', () => resolve({ size: 0 }));
    writer.on('error', reject);
    response.data.on('error', reject);
  });
}

async function runSingleMode() {
  const index = process.argv.indexOf('--single');
  const url = process.argv[index + 1];
  if (!url) { console.error('Usage: node scraper.js --single <url>'); process.exitCode = 1; return; }

  console.log(`Extraction pour: ${url}`);
  const result = await extractMetadataAndLink(url);
  if (result.success && result.download_url) {
    const slug = slugify(result.title);
    const dest = path.join(DOWNLOAD_DIR, `${slug}.zip`);
    await fs.ensureDir(DOWNLOAD_DIR);
    console.log(`Téléchargement de ${result.title}...`);
    try {
      await downloadFile(result.download_url, dest);
      await fs.ensureDir(CATALOG_DIR);
      let catalog = [];
      if (await fs.pathExists(CATALOG_FILE)) catalog = await fs.readJson(CATALOG_FILE);
      const existing = catalog.findIndex(g => g.title === result.title);
      const entry = { ...result, source: 'Single', status: 'downloaded', file: dest };
      if (existing >= 0) catalog[existing] = entry;
      else catalog.push(entry);
      await fs.writeJson(CATALOG_FILE, catalog, { spaces: 2 });
      console.log('Téléchargement terminé et catalogue mis à jour.');
    } catch (err) { console.error('Erreur de téléchargement:', err.message); }
  } else {
    console.log('Aucun lien de téléchargement trouvé.');
  }
}

// ---------------------------------------------------------
// 3. MAIN (SCAN COMPLET)
// ---------------------------------------------------------
async function main() {
  await fs.ensureDir(CATALOG_DIR);
  await fs.ensureDir(DOWNLOAD_DIR);
  const browser = await makeBrowser();
  try {
    const anker = await scrapeAnkerGames(browser);
    const steam = await scrapeSteamRIP(browser);
    const catalog = [...anker, ...steam];
    await fs.writeJson(CATALOG_FILE, catalog, { spaces: 2 });
    console.log(`\nCatalogue sauvegardé: ${catalog.length} jeux.`);
  } catch (err) {
    console.error('Erreur durant le scan:', err);
  } finally {
    await browser.close();
  }
}

if (process.argv.includes('--single')) {
  runSingleMode();
} else {
  main();
}

module.exports = { extractMetadataAndLink, slugify };
