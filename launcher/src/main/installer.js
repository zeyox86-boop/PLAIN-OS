// language: JavaScript, file: launcher/src/main/installer.js
// Détection type d'archive + extraction 7z. Multi-part géré pour RAR/7z/ZIP.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const sevenZipPath = require('7zip-bin').path7za;

let _dir = null, _send = null;

function init(d, s) { _dir = d; _send = s; }

function detectKind(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(16);
  fs.readSync(fd, buf, 0, 16, 0);
  fs.closeSync(fd);
  const head4 = buf.slice(0, 4);
  if (head4.toString('latin1') === 'Rar!') return 'rar';
  if (head4[0] === 0x37 && head4[1] === 0x7A && head4[2] === 0xBC && head4[3] === 0xAF) return '7z';
  if (head4[0] === 0x50 && head4[1] === 0x4B && head4[2] === 0x03 && head4[3] === 0x04) return 'zip';
  return 'unknown';
}

async function extractParts(partPaths, destDir, slug, onProgress) {
  if (!partPaths.length) throw new Error('aucune partie');
  const kind = detectKind(partPaths[0]);
  if (kind === 'unknown') throw new Error('archive non reconnue (ni rar, ni 7z, ni zip)');

  const renamed = [];
  for (let i = 0; i < partPaths.length; i++) {
    const src = partPaths[i];
    let dest;
    if (partPaths.length === 1) {
      dest = path.join(destDir, `${slug}.${kind}`);
    } else if (kind === 'rar') {
      dest = path.join(destDir, `${slug}.part${String(i + 1).padStart(2, '0')}.rar`);
    } else if (kind === '7z') {
      dest = path.join(destDir, `${slug}.7z.${String(i + 1).padStart(3, '0')}`);
    } else {
      dest = i === 0 ? path.join(destDir, `${slug}.zip`) : path.join(destDir, `${slug}.z${String(i).padStart(2, '0')}`);
    }
    fs.renameSync(src, dest);
    renamed.push(dest);
  }

  await new Promise((resolve, reject) => {
    const proc = spawn(sevenZipPath, ['x', renamed[0], `-o${destDir}`, '-y', '-bsp1'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let buf = '';
    proc.stdout.on('data', d => {
      buf += d.toString();
      const m = /(\d+)%/.exec(buf);
      if (m && onProgress) onProgress({ percent: Number(m[1]) });
    });
    proc.stderr.on('data', () => {});
    proc.on('close', code => {
      if (code === 0) resolve();
      else reject(new Error(`7z exit ${code}`));
    });
  });

  for (const r of renamed) {
    try { fs.unlinkSync(r); } catch {}
  }
  return { destDir };
}

module.exports = { init, extractParts };
