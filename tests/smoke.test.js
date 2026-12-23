// Node smoke test — no Electron binary, no framework, no network.
// Verifies: package.json valid, main entry exists, main requires electron,
// preload exists, renderer index exists, electron-builder has win targets,
// build scripts disable publish (--publish never).

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const pkgPath = path.join(root, 'package.json');

assert.ok(fs.existsSync(pkgPath), 'package.json missing');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

const fail = [];
const check = (cond, msg) => {
  if (!cond) fail.push(msg);
};

check(
  typeof pkg.main === 'string' && pkg.main.length > 0,
  'package.json: "main" missing',
);
check(
  pkg.scripts && typeof pkg.scripts.test === 'string',
  'package.json: "scripts.test" missing',
);
check(
  pkg.scripts && typeof pkg.scripts.build === 'string',
  'package.json: "scripts.build" missing',
);
check(
  pkg.scripts?.build?.includes('--publish never'),
  'package.json: scripts.build must include "--publish never"',
);
check(
  pkg.build && pkg.build.appId,
  'package.json: "build.appId" missing',
);
check(
  pkg.build && pkg.build.win && pkg.build.win.target,
  'package.json: "build.win.target" missing',
);

if (pkg.main) {
  const mainAbs = path.join(root, pkg.main);
  check(fs.existsSync(mainAbs), `main entry not found: ${pkg.main}`);

  if (fs.existsSync(mainAbs)) {
    const src = fs.readFileSync(mainAbs, 'utf8');
    check(
      /require\(\s*['"]electron['"]\s*\)/.test(src),
      'main entry does not require("electron")',
    );
    check(
      /BrowserWindow/.test(src),
      'main entry does not reference BrowserWindow',
    );
  }
}

const preloadAbs = path.join(root, 'preload.js');
check(fs.existsSync(preloadAbs), 'preload.js missing');
if (fs.existsSync(preloadAbs)) {
  const src = fs.readFileSync(preloadAbs, 'utf8');
  check(/contextBridge/.test(src), 'preload.js missing contextBridge');
}

const htmlAbs = path.join(root, 'renderer', 'index.html');
check(fs.existsSync(htmlAbs), 'renderer/index.html missing');
if (fs.existsSync(htmlAbs)) {
  const src = fs.readFileSync(htmlAbs, 'utf8');
  check(/<script/.test(src), 'renderer/index.html has no <script>');
}

const filesCfg = (pkg.build && pkg.build.files) || [];
for (const entry of filesCfg) {
  if (entry.includes('*')) continue;
  const abs = path.join(root, entry);
  check(fs.existsSync(abs), `build.files entry missing: ${entry}`);
}

if (fail.length) {
  console.error('✗ smoke tests failed:');
  for (const m of fail) console.error('  - ' + m);
  process.exit(1);
}

console.log('✓ smoke tests passed');
process.exit(0);
