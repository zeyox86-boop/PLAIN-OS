// language: JavaScript, file: launcher/src/main/game-launcher.js
// Trouve le .exe principal dans un dossier + lance detached.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SKIP = /(unins|vcredist|dxsetup|redist|crash|dsetup|directx|dotnet|physx|setup|installer)/i;

function walk(dir, depth) {
  if (depth < 0) return [];
  const out = [];
  let items = [];
  try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const it of items) {
    const p = path.join(dir, it.name);
    if (it.isDirectory()) out.push(...walk(p, depth - 1));
    else if (it.isFile() && /\.exe$/i.test(it.name)) out.push(p);
  }
  return out;
}

function findExecutable(dir) {
  const exes = walk(dir, 3).filter(f => !SKIP.test(path.basename(f)));
  if (!exes.length) return null;
  exes.sort((a, b) => {
    try { return fs.statSync(b).size - fs.statSync(a).size; } catch { return 0; }
  });
  return exes[0];
}

function launch(entry) {
  if (!entry.exe || !fs.existsSync(entry.exe)) throw new Error('exe introuvable');
  const proc = spawn(entry.exe, [], {
    cwd: path.dirname(entry.exe),
    detached: true,
    stdio: 'ignore',
  });
  proc.unref();
  return { ok: true, pid: proc.pid };
}

module.exports = { findExecutable, launch };
