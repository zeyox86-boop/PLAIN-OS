const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const SKIP = /(unins|vcredist|dxsetup|redist|crash|dsetup|directx|dotnet|physx|setup|installer|easyanti|battleye)/i;
const SKIP_DIR = /^(redist|_commonredist|directx|vcredist|support|installer)$/i;

function walk(dir, depth, out) {
  if (depth < 0) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIR.test(e.name)) continue;
      walk(p, depth - 1, out);
    } else if (e.isFile() && /\.exe$/i.test(e.name) && !SKIP.test(e.name)) {
      let size = 0;
      try { size = fs.statSync(p).size; } catch (_) {}
      out.push({ path: p, size });
    }
  }
}

function findExecutable(dir) {
  if (!dir || !fs.existsSync(dir)) return '';
  const found = [];
  walk(dir, 3, found);
  if (!found.length) return '';
  found.sort((a, b) => b.size - a.size);
  return found[0].path;
}

function launch(entry) {
  const exe = entry.exe || findExecutable(entry.installDir);
  if (!exe || !fs.existsSync(exe)) throw new Error('executable introuvable');
  const child = spawn(exe, [], { cwd: path.dirname(exe), detached: true, stdio: 'ignore' });
  child.unref();
  return true;
}

module.exports = { findExecutable, launch };
