const fs = require('fs');
const path = require('path');
const os = require('os');

const DATA_DIR = path.join(process.env.APPDATA || os.homedir(), 'PLAIN-CONSOLE');
const FILE = path.join(DATA_DIR, 'library.json');

function read() {
  try {
    if (!fs.existsSync(FILE)) return [];
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(j) ? j : (j.entries || []);
  } catch (e) { return []; }
}

function write(entries) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(entries, null, 2), 'utf8');
  } catch (e) {}
}

function list() { return read(); }
function get(slug) { return read().find((e) => e.slug === slug) || null; }
function add(entry) {
  const entries = read().filter((e) => e.slug !== entry.slug);
  entries.push(entry);
  write(entries);
  return entry;
}
function remove(slug) {
  write(read().filter((e) => e.slug !== slug));
  return true;
}

module.exports = { list, get, add, remove, FILE, DATA_DIR };
