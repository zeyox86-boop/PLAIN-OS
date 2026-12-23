// language: JavaScript, file: renderer/renderer.js, target: Electron (renderer)
'use strict';

const api = window.api;

// ═══════════════════════════════════════════════════════════════
// UTILS
// ═══════════════════════════════════════════════════════════════
const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of children) {
    if (typeof c === 'string') e.appendChild(document.createTextNode(c));
    else if (c) e.appendChild(c);
  }
  return e;
}

function toast(msg, type = 'info', timeout = 3500) {
  const t = el('div', { class: `toast toast-${type}` }, msg);
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), timeout);
}

function setStatus(text) { $('#status-text').textContent = text; }

// ═══════════════════════════════════════════════════════════════
// TITLEBAR
// ═══════════════════════════════════════════════════════════════
$('#btn-minimize').addEventListener('click', () => api.winMinimize());
$('#btn-maximize').addEventListener('click', () => api.winMaximize());
$('#btn-close').addEventListener('click', () => api.winClose());

api.onWindowState(({ maximized }) => {
  $('#btn-maximize').textContent = maximized ? '❐' : '☐';
});

// ═══════════════════════════════════════════════════════════════
// NAVIGATION
// ═══════════════════════════════════════════════════════════════
let currentView = 'discover';

function navigateTo(view) {
  currentView = view;
  $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${view}`));

  if (view === 'library') refreshLibrary();
  if (view === 'wishlist') refreshWishlist();
  if (view === 'downloads') refreshDownloads();
  if (view === 'settings') loadSettings();
  if (view === 'party') refreshParty();
}

$$('.nav-btn[data-view]').forEach(btn => {
  btn.addEventListener('click', () => navigateTo(btn.dataset.view));
});

$('#btn-bigpicture').addEventListener('click', () => api.openBigPicture());

// ═══════════════════════════════════════════════════════════════
// CARTES DE JEUX
// ═══════════════════════════════════════════════════════════════
function renderGameCard(game, container) {
  const card = el('div', { class: 'game-card' },
    el('img', { src: game.image || '', alt: game.title, onerror: function() { this.style.display = 'none'; } }),
    el('div', { class: 'game-card-info' },
      el('h3', {}, game.title),
      game.version && el('span', { class: 'game-version' }, game.version),
      el('span', { class: `game-source source-${game.source}` }, game.source),
    )
  );
  card.addEventListener('click', () => openGameModal(game));
  container.appendChild(card);
}

function renderGamesGrid(games, container) {
  container.innerHTML = '';
  if (!games?.length) {
    container.appendChild(el('p', { class: 'empty' }, 'No games.'));
    return;
  }
  games.forEach(g => renderGameCard(g, container));
}

// ═══════════════════════════════════════════════════════════════
// DISCOVER
// ═══════════════════════════════════════════════════════════════
async function loadDiscover() {
  setStatus('Loading…');
  const [gotd, discovery] = await Promise.all([
    api.fetchGotd(),
    api.fetchDiscovery(1),
  ]);

  if (gotd.ok) renderGamesGrid(gotd.games, $('#grid-gotd'));
  if (discovery.ok) {
    const games = discovery.games;
    renderGamesGrid(games.slice(0, 12), $('#grid-recent'));
    renderGamesGrid(games.slice(12, 24), $('#grid-popular'));
  }
  setStatus('Ready');
}

// ═══════════════════════════════════════════════════════════════
// SEARCH
// ═══════════════════════════════════════════════════════════════
$('#btn-search').addEventListener('click', performSearch);
$('#search-input').addEventListener('keydown', e => {
  if (e.key === 'Enter') performSearch();
});

async function performSearch() {
  const query = $('#search-input').value.trim();
  if (!query) return;
  const source = $('#search-source').value;
  setStatus('Searching…');

  const res = await api.search(query, 1, source);
  if (res.ok) {
    renderGamesGrid(res.results, $('#grid-search'));
    navigateTo('search');
  } else {
    toast(res.error || 'Search failed', 'error');
  }
  setStatus('Ready');
}

// ═══════════════════════════════════════════════════════════════
// MODAL DE JEU
// ═══════════════════════════════════════════════════════════════
let currentGame = null;

function openGameModal(game) {
  currentGame = game;
  $('#modal-cover').src = game.image || '';
  $('#modal-title').textContent = game.title;
  $('#modal-version').textContent = game.version || '';
  $('#modal-genre').textContent = game.genre || '';
  $('#game-modal').classList.add('active');
}

$('#modal-close').addEventListener('click', () => $('#game-modal').classList.remove('active'));
$('#game-modal .modal-backdrop').addEventListener('click', () => $('#game-modal').classList.remove('active'));

$('#modal-download').addEventListener('click', async () => {
  if (!currentGame) return;
  setStatus(`Fetching ${currentGame.title}…`);

  const page = await api.getGamePage(currentGame.url);
  if (!page.ok) { toast(page.error || 'Could not load game page', 'error'); return; }

  const directUrl = page.links?.[0];
  if (!directUrl) { toast('No download link found', 'error'); return; }

  const resolved = await api.resolveBzzhr(directUrl);
  const fileUrl = resolved.directUrl || directUrl;
  const filename = `${currentGame.title.replace(/[^\w\s-]/g, '').replace(/\s+/g, '_')}.zip`;
  const destDir = await api.getSettings().then(r => r.settings.gamesDir).catch(() => null);

  const result = await api.startDownload({
    gameId: currentGame.title.toLowerCase().replace(/\s+/g, '-'),
    title: currentGame.title,
    fileUrl,
    filename,
    destDir,
    refererUrl: currentGame.url,
  });

  if (result.ok) {
    toast(`${currentGame.title} downloaded`, 'success');
    $('#game-modal').classList.remove('active');
  } else {
    toast(result.reason || 'Download failed', 'error');
  }
  setStatus('Ready');
});

$('#modal-wishlist').addEventListener('click', async () => {
  if (!currentGame) return;
  const res = await api.toggleWishlist({
    id: currentGame.title.toLowerCase().replace(/\s+/g, '-'),
    ...currentGame,
  });
  toast(res.wishlisted ? 'Added to wishlist' : 'Removed from wishlist', 'info');
});

$('#modal-trailer').addEventListener('click', async () => {
  if (!currentGame) return;
  const res = await api.getTrailerVideoId(currentGame.url);
  if (res.ok && res.videoId) {
    api.openTrailer(res.videoId, currentGame.title);
  } else {
    toast('No trailer found', 'info');
  }
});

// ═══════════════════════════════════════════════════════════════
// LIBRARY
// ═══════════════════════════════════════════════════════════════
async function refreshLibrary() {
  const { library } = await api.getLibrary();
  const list = $('#library-list');
  list.innerHTML = '';
  if (!library?.length) {
    list.appendChild(el('p', { class: 'empty' }, 'No games in library. Download one from Discover.'));
    return;
  }

  for (const game of library) {
    const row = el('div', { class: 'library-item' },
      el('div', { class: 'library-title' }, game.title || game.id),
      el('span', { class: `library-status status-${game.status}` }, game.statusMsg || game.status),
      el('div', { class: 'library-actions' },
        game.status === 'installed' && el('button', { onclick: () => api.launchGame(game.id) }, '▶ Play'),
        game.status === 'installed' && el('button', { onclick: () => api.uninstallGame(game.id) }, '🗑 Delete'),
        game.status === 'extract-failed' && el('button', { onclick: () => api.retryExtract(game.id) }, '↻ Retry extract'),
        ['downloading', 'extracting', 'paused'].includes(game.status) && el('button', { onclick: () => api.cancelDownload(game.id) }, '✕ Cancel'),
      ),
      game.playtime && el('span', { class: 'playtime' }, formatPlaytime(game.playtime)),
    );
    list.appendChild(row);
  }
}

function formatPlaytime(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

// ═══════════════════════════════════════════════════════════════
// WISHLIST
// ═══════════════════════════════════════════════════════════════
async function refreshWishlist() {
  const { wishlist } = await api.getWishlist();
  renderGamesGrid(wishlist, $('#grid-wishlist'));
}

// ═══════════════════════════════════════════════════════════════
// DOWNLOADS
// ═══════════════════════════════════════════════════════════════
async function refreshDownloads() {
  const { queue } = await api.getDownloadQueue();
  const list = $('#downloads-list');
  list.innerHTML = '';
  if (!queue?.length) {
    list.appendChild(el('p', { class: 'empty' }, 'No active downloads.'));
    return;
  }
  for (const d of queue) {
    const row = el('div', { class: 'download-item' },
      el('div', { class: 'download-title' }, d.title || d.id),
      el('div', { class: 'download-status' }, d.statusMsg || d.status),
      d.status === 'paused' && el('button', { onclick: () => api.resumeDownload(d.id) }, '▶ Resume'),
      d.status === 'downloading' && el('button', { onclick: () => api.pauseDownload(d.id) }, '⏸ Pause'),
      el('button', { onclick: () => api.cancelDownload(d.id) }, '✕ Cancel'),
    );
    list.appendChild(row);
  }
}

// ═══════════════════════════════════════════════════════════════
// PARTY
// ═══════════════════════════════════════════════════════════════
let partyState = null;

async function refreshParty() {
  const { state } = await api.partyState();
  partyState = state;
  updatePartyUI();
}

function updatePartyUI() {
  const info = $('#party-info');
  const members = $('#party-members');
  const leaveBtn = $('#party-leave');

  if (!partyState?.active) {
    info.textContent = 'Not in a party.';
    members.innerHTML = '';
    leaveBtn.disabled = true;
    return;
  }

  info.textContent = `Party ${partyState.roomId} — ${partyState.roomName} (${partyState.role})`;
  leaveBtn.disabled = false;

  members.innerHTML = '';
  for (const m of partyState.members || []) {
    members.appendChild(el('div', { class: 'party-member' },
      `${m.name} — ${m.ip}${m.isHost ? ' (host)' : ''}`
    ));
  }
}

$('#party-create').addEventListener('click', async () => {
  const res = await api.partyCreate({ name: 'My Party' });
  if (res.ok) {
    toast(`Room created: ${res.roomId}`, 'success');
    refreshParty();
  } else {
    toast(res.error || 'Failed to create party', 'error');
  }
});

$('#party-join').addEventListener('click', async () => {
  const roomId = prompt('Room ID:');
  if (!roomId) return;
  const ip = prompt('Host IP (10.42.0.1):', '10.42.0.1');
  const res = await api.partyJoin({ roomId, ip });
  if (res.ok) {
    toast(`Joined ${roomId}`, 'success');
    refreshParty();
  } else {
    toast(res.error || 'Failed to join', 'error');
  }
});

$('#party-leave').addEventListener('click', async () => {
  await api.partyLeave();
  toast('Left party', 'info');
  refreshParty();
});

$('#party-chat-input').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.value.trim()) {
    api.partySendChat(e.target.value.trim());
    e.target.value = '';
  }
});

api.onPartyState(state => { partyState = state; updatePartyUI(); });
api.onPartyChat(msg => {
  const log = $('#party-chat-log');
  log.appendChild(el('div', { class: 'chat-msg' }, `${msg.from}: ${msg.message}`));
  log.scrollTop = log.scrollHeight;
});

// ═══════════════════════════════════════════════════════════════
// SETTINGS
// ═══════════════════════════════════════════════════════════════
async function loadSettings() {
  const { settings } = await api.getSettings();
  $('#setting-theme').value = settings.theme || 'carbon';
  $('#setting-accent').value = settings.accent || '#60CDFF';
  $('#setting-games-dir').value = settings.gamesDir || '';
  $('#setting-close-to-tray').checked = settings.closeToTray !== false;
  $('#setting-auto-update').checked = settings.autoUpdate !== false;
  $('#setting-delete-archive').checked = settings.deleteArchiveAfterExtract !== false;
  $('#setting-language').value = settings.language || 'en';
}

$('#setting-theme').addEventListener('change', e => api.setTheme(e.target.value));
$('#setting-accent').addEventListener('change', e => api.setAccentColor(e.target.value));
$('#setting-close-to-tray').addEventListener('change', e => api.saveSettings({ closeToTray: e.target.checked }));
$('#setting-auto-update').addEventListener('change', e => api.saveSettings({ autoUpdate: e.target.checked }));
$('#setting-delete-archive').addEventListener('change', e => api.saveSettings({ deleteArchiveAfterExtract: e.target.checked }));
$('#setting-language').addEventListener('change', e => api.setLanguage(e.target.value));

$('#btn-pick-folder').addEventListener('click', async () => {
  const res = await api.pickFolder();
  if (res.ok) {
    $('#setting-games-dir').value = res.path;
    api.saveSettings({ gamesDir: res.path });
  }
});

$('#btn-export-config').addEventListener('click', () => api.exportConfig());
$('#btn-import-config').addEventListener('click', async () => {
  const res = await api.importConfig('');
  if (res.ok) toast('Config imported', 'success');
});
$('#btn-clear-cache').addEventListener('click', async () => {
  await api.clearCache();
  toast('Cache cleared', 'success');
});
$('#btn-check-updates').addEventListener('click', async () => {
  const res = await api.checkForUpdates();
  toast(res.available ? `Update available: ${res.version}` : 'Up to date', 'info');
});

api.onThemeChange(theme => {
  document.documentElement.setAttribute('data-theme', theme);
});

// ═══════════════════════════════════════════════════════════════
// ÉVÉNEMENTS MAIN → RENDERER
// ═══════════════════════════════════════════════════════════════
api.onDownloadProgress(({ gameId, title, pct }) => {
  setStatus(`Downloading ${title} — ${pct}%`);
});

api.onDownloadStatus(d => {
  setStatus(`${d.title || d.gameId}: ${d.status}`);
});

api.onLibraryUpdate(() => {
  if (currentView === 'library') refreshLibrary();
  if (currentView === 'downloads') refreshDownloads();
});

api.onGameLaunched(({ title }) => {
  toast(`${title} launched`, 'success');
  setStatus(`Playing ${title}`);
});

api.onGameExited(({ title, duration }) => {
  toast(`${title} closed (${formatPlaytime(duration)})`, 'info');
  setStatus('Ready');
});

api.onAchievement(({ achievementId }) => {
  toast(`Achievement unlocked: ${achievementId}`, 'success');
});

api.onUpdateAvailable(d => {
  toast(`Update ${d.version} available`, 'info', 8000);
});

api.onToast(msg => toast(msg));

// ═══════════════════════════════════════════════════════════════
// INIT
// ═══════════════════════════════════════════════════════════════
async function init() {
  const info = await api.getAppInfo();
  $('#status-version').textContent = `v${info.version}`;

  const settings = (await api.getSettings()).settings;
  if (settings.theme) document.documentElement.setAttribute('data-theme', settings.theme);

  const onboarding = await api.isOnboardingComplete();
  if (!onboarding.complete) {
    api.openOnboarding();
  } else {
    loadDiscover();
  }
}

init();
