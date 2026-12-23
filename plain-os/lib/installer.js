'use strict';
/**
 * installer.js — téléchargement (aria2c), extraction (7-Zip) et détection d'exécutable.
 * Le module ne modifie pas les jeux : il produit un chemin d'exécutable.
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

function resPath(sub, bin) {
  const base = require('electron').app.isPackaged
    ? process.resourcesPath
    : path.join(__dirname, '..', 'resources');
  return path.join(base, sub, bin);
}
const getAria2 = () => resPath('aria2', 'aria2c.exe');
const get7za = () => resPath('7zip', '7za.exe');

function downloadArchive({ url, destDir, filename, referer }) {
  return new Promise((resolve, reject) => {
    const aria2 = getAria2();
    if (!fs.existsSync(aria2)) return reject(new Error(`aria2c introuvable : ${aria2}`));
    fs.mkdirSync(destDir, { recursive: true });

    const args = [
      url, '--dir', destDir, '--out', filename,
      '--continue=true', '--max-connection-per-server=4', '--split=4',
      '--max-tries=5', '--retry-wait=3', '--auto-file-renaming=false', '--allow-overwrite=true',
      '--user-agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    ];
    if (referer) args.push('--referer', referer);

    const proc = cp.spawn(aria2, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stdout.on('data', (d) => {
      const m = d.toString().match(/\((\d+)%\)/);
      if (m) console.log(`[aria2] ${m[1]}%`);
    });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('close', (code) => {
      if (code === 0) resolve({ ok: true, path: path.join(destDir, filename) });
      else reject(new Error(`aria2c exit ${code}: ${stderr.slice(-300)}`));
    });
    proc.on('error', reject);
  });
}

function extractArchive(archivePath, destDir) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(destDir, { recursive: true });
    const sevenZip = get7za();

    if (fs.existsSync(sevenZip)) {
      const proc = cp.spawn(sevenZip, ['x', archivePath, `-o${destDir}`, '-y'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let err = '';
      proc.stderr.on('data', (d) => { err += d.toString(); });
      proc.on('close', (code) => {
        if (code === 0) resolve({ ok: true });
        else reject(new Error(`7za exit ${code}: ${err.slice(-300)}`));
      });
      proc.on('error', reject);
    } else {
      const ps = `Expand-Archive -LiteralPath '${archivePath}' -DestinationPath '${destDir}' -Force`;
      const proc = cp.spawn('powershell', ['-NoProfile', '-Command', ps], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let err = '';
      proc.stderr.on('data', (d) => { err += d.toString(); });
      proc.on('close', (code) => {
        if (code === 0) resolve({ ok: true });
        else reject(new Error(`Extraction PowerShell échouée : ${err.slice(-300)}`));
      });
      proc.on('error', reject);
    }
  });
}

const EXE_BLACKLIST = [
  'vcredist', 'dxsetup', 'directx', 'dotnet', 'oalinst', 'xnafx',
  'unins', 'uninstall', 'crash', 'report', 'helper', 'updater',
  'ue4prereqsetup', 'easyanticheat', 'battleye', 'steam_api',
];
const EXE_HINTS = ['game', 'play', 'start', 'launch', 'main', 'client'];

function scoreExe(filePath, fileName, depth) {
  const lower = fileName.toLowerCase();
  for (const b of EXE_BLACKLIST) if (lower.includes(b)) return -999;
  let score = 0;
  for (const w of EXE_HINTS) if (lower.includes(w)) { score += 30; break; }
  score -= depth * 5;
  const parent = path.basename(path.dirname(filePath)).toLowerCase();
  if (lower.includes(parent) || parent.includes(lower.replace('.exe', ''))) score += 20;
  try {
    if (fs.statSync(filePath).size > 5 * 1024 * 1024) score += 15;
  } catch {}
  return score;
}

function detectExecutable(installDir) {
  const candidates = [];
  function walk(dir, depth) {
    if (depth > 5) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!/^(redist|_commonredist|directx|vcredist|dotnet|support|manual|docs?|locale|config|save|saves)$/i.test(e.name)) {
          walk(full, depth + 1);
        }
      } else if (/\.exe$/i.test(e.name)) {
        const score = scoreExe(full, e.name, depth);
        if (score > -999) candidates.push({ path: full, name: e.name, score });
      }
    }
  }
  walk(installDir, 0);
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] || null;
}

async function installGame({ pageUrl, html, destDir, gameId }) {
  const { resolveDownloadUrl } = require('./scraper');
  const resolved = await resolveDownloadUrl(pageUrl, html);
  if (!resolved.ok) throw new Error(resolved.error);

  const ext = resolved.url.match(/\.(zip|rar|7z)/i)?.[0] || '.zip';
  const filename = `${gameId}${ext}`;

  const dl = await downloadArchive({ url: resolved.url, destDir, filename, referer: pageUrl });
  await extractArchive(dl.path, destDir);
  const exe = detectExecutable(destDir);

  if (fs.existsSync(dl.path)) fs.unlinkSync(dl.path);
  return { exePath: exe?.path || null, exeName: exe?.name || null, installDir: destDir };
}

module.exports = { downloadArchive, extractArchive, detectExecutable, installGame, scoreExe };
