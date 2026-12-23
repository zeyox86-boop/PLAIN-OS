import os

HERE = os.path.dirname(os.path.abspath(__file__))
JS_PATH = os.path.join(HERE, "src", "main", "autoscrape.js")
IDX_PATH = os.path.join(HERE, "src", "renderer", "index.html")

JS = r'''const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

class AutoScrape {
  constructor(opts) {
    this.dataDir = opts.dataDir;
    this.projectRoot = opts.projectRoot;
    this.target = path.join(this.dataDir, 'catalog.json');
    this.marker = path.join(this.dataDir, '.catalog_done');
    this.onProgress = opts.onProgress || (() => {});
    this.onCatalog = opts.onCatalog || (() => {});
    this.onDone = opts.onDone || (() => {});
    this.log = opts.log || (() => {});
    this.proc = null;
    this.running = false;
    this.done = 0;
    this.total = 0;
    this.lastError = null;
    this._lastEmit = 0;
  }

  count() {
    try {
      const j = JSON.parse(fs.readFileSync(this.target, 'utf8'));
      return (j.games || []).length;
    } catch (e) { return 0; }
  }

  isComplete() {
    try { return fs.existsSync(this.marker); } catch (e) { return false; }
  }

  state() {
    return {
      running: this.running,
      done: this.done,
      total: this.total,
      count: this.count(),
      complete: this.isComplete(),
      error: this.lastError,
    };
  }

  ensure() {
    if (this.running) return;
    if (this.isComplete() && this.count() > 0) return;
    this.run();
  }

  force() {
    try { fs.unlinkSync(this.marker); } catch (e) {}
    if (!this.running) this.run();
  }

  scriptPath() {
    const anker = path.join(this.projectRoot, 'scripts', 'scrape_anker_all.py');
    if (fs.existsSync(anker)) return anker;
    return path.join(this.projectRoot, 'scripts', 'scrape_catalog.py');
  }

  run() {
    const script = this.scriptPath();
    if (!fs.existsSync(script)) {
      this.lastError = 'script de scraping introuvable';
      this.onDone({ ok: false, error: this.lastError });
      return;
    }
    const isAnker = /scrape_anker_all\.py$/.test(script);
    const args = isAnker
      ? [script]
      : [script, '--max-games', '50000', '--pages', '2000', '--workers', '8', '--rate', '12', '--resume', '--out', this.target];

    this.running = true;
    this.done = this.count();
    this.total = this.done || 1;
    this.lastError = null;
    this.log('spawn python ' + args.join(' '));

    try {
      this.proc = spawn('python', args, { cwd: this.projectRoot, windowsHide: true });
    } catch (e) {
      this.running = false;
      this.lastError = String(e);
      this.onDone({ ok: false, error: this.lastError });
      return;
    }

    let buf = '';
    const handleLine = (line) => {
      const t = line.trim();
      if (!t) return;
      if (t.startsWith('PROGRESS ')) {
        const m = t.match(/^PROGRESS (\d+)\s*\/\s*(\d+)/);
        if (m) {
          this.done = parseInt(m[1], 10);
          this.total = parseInt(m[2], 10) || this.total;
          const now = Date.now();
          if (now - this._lastEmit > 250) {
            this._lastEmit = now;
            this.onProgress({ done: this.done, total: this.total, count: this.count() });
          }
        }
      } else if (t.startsWith('WROTE ')) {
        this.onCatalog();
      } else {
        this.log(t);
      }
    };

    this.proc.stdout.on('data', (c) => {
      buf += c.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        handleLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    });
    this.proc.stderr.on('data', (c) => this.log('[err] ' + c.toString().trim()));
    this.proc.on('error', (e) => {
      this.running = false;
      this.lastError = 'python introuvable: ' + e.code;
      this.onDone({ ok: false, error: this.lastError });
    });
    this.proc.on('exit', (code) => {
      this.running = false;
      this.proc = null;
      if (code === 0) {
        this.done = this.count();
        this.total = this.done;
        try { fs.writeFileSync(this.marker, new Date().toISOString(), 'utf8'); } catch (e) {}
        this.onCatalog();
        this.onDone({ ok: true, count: this.count() });
      } else {
        this.lastError = 'scraper exit ' + code;
        this.onDone({ ok: false, code, error: this.lastError });
      }
    });
  }

  stop() {
    if (this.proc) { try { this.proc.kill(); } catch (e) {} }
  }
}

module.exports = { AutoScrape };
'''

os.makedirs(os.path.dirname(JS_PATH), exist_ok=True)
with open(JS_PATH, "w", encoding="utf-8", newline="\n") as fh:
    fh.write(JS)
print("wrote", JS_PATH)

try:
    s = open(IDX_PATH, encoding="utf-8").read()
    s2 = s.replace("Recuperation des jeux SteamRIP + AnkerGames",
                   "Recuperation de tous les jeux AnkerGames")
    if s2 != s:
        open(IDX_PATH, "w", encoding="utf-8").write(s2)
        print("patched index.html")
except Exception as e:
    print("index patch skipped:", e)