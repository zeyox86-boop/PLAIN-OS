const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const sevenZip = require('7zip-bin');

function kindOf(file) {
  const buf = Buffer.alloc(8);
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    fs.readSync(fd, buf, 0, 8, 0);
  } catch (e) {
    return 'unknown';
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch (e) {}
  }
  if (buf.slice(0, 4).toString('latin1') === 'Rar!') return 'rar';
  if (buf[0] === 0x37 && buf[1] === 0x7A && buf[2] === 0xBC && buf[3] === 0xAF) return '7z';
  if (buf[0] === 0x50 && buf[1] === 0x4B) return 'zip';
  return 'unknown';
}

function extract(archive, dest) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(dest, { recursive: true });
    const bin = sevenZip.path7za;
    const args = ['x', archive, '-o' + dest, '-y', '-bso0', '-bsp0'];
    const p = spawn(bin, args, { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve(true);
      else reject(new Error('7za exit ' + code + ' ' + err.slice(0, 200)));
    });
  });
}

module.exports = { kindOf, extract };
