/* PLAIN-OS - installation en arriere-plan
   - icone dans la zone de notification (tray)
   - fermer la fenetre = l'installation continue en arriere-plan
   - empeche la mise en veille pendant ce temps
*/
const { app, BrowserWindow, Tray, Menu, nativeImage, Notification, powerSaveBlocker } = require('electron');

const APP_ID = 'com.plainconsole.launcher';

let tray = null;
let realQuit = false;
let started = false;
let psb = null;
let noticed = false;
const wired = new WeakSet();

function getWin() {
  const ws = BrowserWindow.getAllWindows();
  for (var i = 0; i < ws.length; i++) {
    if (ws[i] && !ws[i].isDestroyed()) return ws[i];
  }
  return null;
}

/* icone 32x32 dessinee en memoire (aucun fichier image necessaire) */
function makeIcon() {
  const S = 32;
  const buf = Buffer.alloc(S * S * 4, 0);
  const put = function (x, y, r, g, b) {
    if (x < 0 || y < 0 || x >= S || y >= S) return;
    const i = (y * S + x) * 4;
    buf[i] = b; buf[i + 1] = g; buf[i + 2] = r; buf[i + 3] = 255;
  };
  for (var y = 0; y < S; y++) {
    for (var x = 0; x < S; x++) {
      const dx = Math.min(x, S - 1 - x);
      const dy = Math.min(y, S - 1 - y);
      if (dx < 7 && dy < 7 && Math.hypot(dx - 7, dy - 7) > 7) continue;
      put(x, y, 124, 92, 255);
    }
  }
  for (var yy = 9; yy <= 22; yy++) {
    const k = 1 - Math.abs(yy - 15.5) / 6.5;
    const xmax = Math.round(10 + 12 * k);
    for (var xx = 10; xx <= xmax; xx++) put(xx, yy, 255, 255, 255);
  }
  try {
    const img = nativeImage.createFromBitmap(buf, { width: S, height: S });
    if (!img.isEmpty()) return img;
  } catch (e) {}
  try { return nativeImage.createEmpty(); } catch (e) { return null; }
}

function startBlocker() {
  if (psb !== null) return;
  try { psb = powerSaveBlocker.start('prevent-app-suspension'); } catch (e) { psb = null; }
}

function stopBlocker() {
  if (psb === null) return;
  try { powerSaveBlocker.stop(psb); } catch (e) {}
  psb = null;
}

function hideWin(win) {
  if (!win || win.isDestroyed()) return;
  if (!tray) return;
  try { win.hide(); } catch (e) {}
  startBlocker();
  if (!noticed) {
    noticed = true;
    try {
      new Notification({
        title: 'PLAIN CONSOLE',
        body: "L'installation continue en arriere-plan. Clique sur l'icone dans la barre pour revenir.",
        silent: true
      }).show();
    } catch (e) {}
  }
}

function showWin() {
  const w = getWin();
  stopBlocker();
  if (!w) return;
  try { if (w.isMinimized()) w.restore(); } catch (e) {}
  try { w.show(); } catch (e) {}
  try { w.focus(); } catch (e) {}
}

function quitNow() {
  realQuit = true;
  stopBlocker();
  try { app.quit(); } catch (e) { try { app.exit(0); } catch (e2) {} }
}

function createTray() {
  if (tray) return;
  try {
    const icon = makeIcon();
    if (!icon) return;
    tray = new Tray(icon);
    tray.setToolTip('PLAIN CONSOLE - installation en arriere-plan');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Ouvrir PLAIN CONSOLE', click: showWin },
      { type: 'separator' },
      { label: 'Les installations continuent en arriere-plan', enabled: false },
      { type: 'separator' },
      { label: 'Quitter', click: quitNow }
    ]));
    tray.on('click', showWin);
    tray.on('double-click', showWin);
  } catch (e) {
    tray = null;
    console.error('[background] tray', e);
  }
}

function wire(win) {
  if (!win || win.isDestroyed() || wired.has(win)) return;
  wired.add(win);
  try {
    if (win.webContents) win.webContents.setBackgroundThrottling(false);
  } catch (e) {}
  win.on('close', function (e) {
    if (realQuit) return;
    if (!tray) return;
    e.preventDefault();
    hideWin(win);
  });
}

function init() {
  if (started) return;
  started = true;

  try { app.setAppUserModelId(APP_ID); } catch (e) {}

  try {
    const got = app.requestSingleInstanceLock();
    if (!got) {
      realQuit = true;
      app.quit();
      return;
    }
  } catch (e) {}

  app.on('second-instance', function () { showWin(); });

  app.on('before-quit', function (e) {
    if (realQuit) return;
    const w = getWin();
    if (!w || !tray) return;
    if (!w.isVisible()) return;
    e.preventDefault();
    hideWin(w);
  });

  app.on('browser-window-created', function (_e, win) { wire(win); });
  app.on('will-quit', function () { stopBlocker(); });

  app.whenReady().then(function () {
    createTray();
    const t = setInterval(function () {
      const w = getWin();
      if (w) wire(w);
    }, 300);
    setTimeout(function () { clearInterval(t); }, 30000);
  }).catch(function () {});
}

module.exports = { init: init };