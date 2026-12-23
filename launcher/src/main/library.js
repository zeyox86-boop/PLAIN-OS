// language: JavaScript, file: launcher/src/main/library.js
const fs = require('node:fs');
const path = require('node:path');

let dir = null, data = { installed: [] };

function init(d) {
  dir = d;
  const p = path.join(dir, 'library.json');
  if (fs.existsSync(p)) {
    try { data = JSON.parse(fs.readFileSync(p, 'utf-8')); }
    catch { data = { installed: [] }; }
  }
  if (!Array.isArray(data.installed)) data.installed = [];
}

function save() {
  fs.writeFileSync(path.join(dir, 'library.json'), JSON.stringify(data, null, 2), 'utf-8');
}

function list() { return data.installed; }
function get(slug) { return data.installed.find(x => x.slug === slug); }

function add(entry) {
  const full = {
    slug: entry.slug,
    title: entry.title || entry.slug,
    installDir: entry.installDir,
    exe: entry.exe,
    installedAt: entry.installedAt || new Date().toISOString(),
    sizeBytes: entry.sizeBytes || null,
  };
  const i = data.installed.findIndex(x => x.slug === entry.slug);
  if (i >= 0) data.installed[i] = full; else data.installed.push(full);
  save();
  return full;
}

function remove(slug) {
  data.installed = data.installed.filter(x => x.slug !== slug);
  save();
  return { ok: true };
}

module.exports = { init, list, get, add, remove };
