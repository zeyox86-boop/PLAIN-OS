const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const state = {
  catalog: { count: 0, games: [], scraped_at: null },
  library: [],
  downloads: [],
  view: 'home',
  detail: null,
  detailTab: 'apercu',
  query: '',
  source: 'all',
  gridShown: 0,
  bootVisible: false,
  boot: { done: 0, total: 0, startedAt: 0 },
};

/* ---------------- helpers ---------------- */

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function coverOf(g) {
  return g.cover_local_url || g.cover || '';
}

function toast(msg, ms) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), ms || 2600);
}

function fmtSize(s) {
  return s || '';
}

/* ---------------- data ---------------- */

async function loadCatalog() {
  try {
    const c = await window.plain.catalog.get();
    state.catalog = { count: c.count || 0, games: c.games || [], scraped_at: c.scraped_at || null };
  } catch (e) {
    state.catalog = { count: 0, games: [], scraped_at: null };
  }
}

async function loadLibrary() {
  try { state.library = await window.plain.library.list() || []; }
  catch (e) { state.library = []; }
}

async function reloadAll() {
  await loadCatalog();
  await loadLibrary();
  renderInstalledSidebar();
  renderCurrentView();
}

/* ---------------- chrome ---------------- */

function bindChrome() {
  $('#win-min').addEventListener('click', () => window.plain.window.min());
  $('#win-max').addEventListener('click', () => window.plain.window.max());
  $('#win-close').addEventListener('click', () => window.plain.window.close());

  $$('.nav-item').forEach((b) => {
    b.addEventListener('click', () => {
      state.view = b.dataset.view;
      state.detail = null;
      syncNav();
      renderCurrentView();
    });
  });

  const search = $('#search');
  let deb;
  search.addEventListener('input', () => {
    clearTimeout(deb);
    deb = setTimeout(() => {
      state.query = search.value;
      if (state.view !== 'browse' && state.view !== 'detail') {
        state.view = 'browse';
        syncNav();
      }
      renderCurrentView();
    }, 180);
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      search.focus();
      search.select();
    }
    if (e.key === 'Escape') {
      if (state.view === 'detail') { goBackOrHome(); }
    }
  });

  $('#nav-back').addEventListener('click', () => goBackOrHome());
}

function syncNav() {
  $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));
}

function goBackOrHome() {
  state.detail = null;
  state.view = 'home';
  syncNav();
  renderCurrentView();
}

/* ---------------- scrape / boot ---------------- */

function bindScrape() {
  window.plain.scrape.onProgress((p) => {
    state.boot.done = p.done;
    state.boot.total = p.total || 2800;
    if (!state.boot.startedAt) state.boot.startedAt = Date.now();
    if (!state.bootVisible) showBoot();
    updateBoot();
  });

  window.plain.scrape.onCatalog(async () => {
    await loadCatalog();
    renderInstalledSidebar();
    renderCurrentView();
  });

  window.plain.scrape.onDone(async (r) => {
    await reloadAll();
    hideBoot();
    if (r && r.ok) toast('Catalogue prêt : ' + state.catalog.count + ' jeux');
    else if (r && r.error) toast('Catalogue incomplet : ' + r.error, 6000);
  });
}

function showBoot() {
  state.bootVisible = true;
  $('#boot').classList.remove('hidden');
  updateBoot();
}

function hideBoot() {
  state.bootVisible = false;
  $('#boot').classList.add('hidden');
}

function updateBoot() {
  const { done, total } = state.boot;
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  $('#boot-fill').style.width = pct + '%';
  $('#boot-count').textContent = done + ' / ' + total + ' jeux';
  if (state.boot.startedAt && done > 0) {
    const elapsed = (Date.now() - state.boot.startedAt) / 1000;
    const rate = done / Math.max(elapsed, 1);
    const left = Math.max(0, total - done) / Math.max(rate, 0.01);
    const mins = Math.floor(left / 60);
    const secs = Math.round(left % 60);
    $('#boot-eta').textContent = left > 5 ? ('~' + mins + ' min ' + secs + ' s') : 'presque fini';
  } else {
    $('#boot-eta').textContent = '';
  }
}

/* ---------------- sidebar installed ---------------- */

function renderInstalledSidebar() {
  const list = state.library || [];
  $('#installed-count').textContent = String(list.length);
  const root = $('#installed-list');
  root.innerHTML = '';
  for (const it of list.slice(0, 30)) {
    const el = document.createElement('div');
    el.className = 'installed-item';
    el.textContent = it.title || it.slug;
    el.title = it.title || it.slug;
    el.addEventListener('click', async () => {
      const r = await window.plain.game.launch(it.slug);
      if (r && r.ok === false) toast(r.error || 'Lancement impossible');
      else toast('Lancement de ' + (it.title || it.slug) + '...');
    });
    root.appendChild(el);
  }
}

/* ---------------- views ---------------- */

function renderCurrentView() {
  ['home', 'browse', 'library', 'downloads', 'detail'].forEach((v) => {
    const el = $('#view-' + v);
    if (el) el.classList.toggle('hidden', state.view !== v);
  });
  if (state.view === 'home') renderHome();
  else if (state.view === 'browse') renderBrowse();
  else if (state.view === 'library') renderLibrary();
  else if (state.view === 'downloads') renderDownloads();
  else if (state.view === 'detail') renderDetail();
}

function emptyHtml(title, sub) {
  return '<div class="empty"><h2>' + esc(title) + '</h2><p>' + esc(sub || '') + '</p></div>';
}

function cardEl(g) {
  const el = document.createElement('article');
  el.className = 'card';
  el.innerHTML =
    '<div class="card-cover"><img loading="lazy" src="' + esc(coverOf(g)) + '" alt=""></div>' +
    '<div class="card-body">' +
      '<h3>' + esc(g.title) + '</h3>' +
      '<div class="card-meta"><span>' + esc(g.source || '') + '</span><span>' + esc(fmtSize(g.size)) + '</span></div>' +
    '</div>';
  el.addEventListener('click', () => openDetail(g.slug));
  return el;
}

function filteredGames() {
  const q = state.query.trim().toLowerCase();
  let list = state.catalog.games || [];
  if (state.source !== 'all') list = list.filter((g) => g.source === state.source);
  if (q) list = list.filter((g) => (g.title || '').toLowerCase().includes(q));
  return list;
}

function renderHome() {
  const root = $('#view-home');
  const games = state.catalog.games || [];
  if (!games.length) {
    root.innerHTML = emptyHtml('Catalogue en cours de chargement', 'Le launcher récupère les jeux automatiquement au démarrage.');
    return;
  }
  const top = games.slice().sort((a, b) => (b.downloads ? b.downloads.length : 0) - (a.downloads ? a.downloads.length : 0)).slice(0, 12);
  const recent = games.slice(0, 20);
  const sample = games.slice().sort(() => Math.random() - 0.5).slice(0, 20);

  root.innerHTML =
    '<section class="hero" id="hero"></section>' +
    '<div class="row-block"><h2>Populaires</h2><div class="row" id="row-pop"></div></div>' +
    '<div class="row-block"><h2>Récents</h2><div class="row" id="row-new"></div></div>' +
    '<div class="row-block"><h2>Découvrir</h2><div class="row" id="row-dic"></div></div>';

  const heroGame = top[0] || games[0];
  const hero = $('#hero');
  hero.style.backgroundImage = 'url("' + coverOf(heroGame) + '")';
  hero.innerHTML =
    '<div class="hero-inner">' +
      '<h1>' + esc(heroGame.title) + '</h1>' +
      '<p>' + esc((heroGame.description || '').slice(0, 220)) + '</p>' +
      '<div class="hero-actions">' +
        '<button class="btn" id="hero-open">Voir la fiche</button>' +
      '</div>' +
    '</div>';
  $('#hero-open').addEventListener('click', () => openDetail(heroGame.slug));

  const fill = (id, list) => {
    const el = $(id);
    for (const g of list) el.appendChild(cardEl(g));
  };
  fill('#row-pop', top);
  fill('#row-new', recent);
  fill('#row-dic', sample);
}

function renderBrowse() {
  const root = $('#view-browse');
  const all = filteredGames();

  root.innerHTML =
    '<div class="page-head">' +
      '<h1>' + (state.query ? 'Résultats' : 'Parcourir') + '</h1>' +
      '<div class="chips">' +
        '<button class="chip ' + (state.source === 'all' ? 'active' : '') + '" data-src="all">Tous</button>' +
        '<button class="chip ' + (state.source === 'steamrip' ? 'active' : '') + '" data-src="steamrip">SteamRIP</button>' +
        '<button class="chip ' + (state.source === 'ankergames' ? 'active' : '') + '" data-src="ankergames">AnkerGames</button>' +
      '</div>' +
      '<span style="margin-left:auto;color:#7d8590;font-size:12.5px">' + all.length + ' jeux</span>' +
    '</div>' +
    '<div class="grid" id="grid"></div>' +
    '<div class="grid-more" id="grid-more"></div>';

  $$('.chip', root).forEach((b) => b.addEventListener('click', () => {
    state.source = b.dataset.src;
    renderBrowse();
  }));

  state.gridShown = 0;
  const grid = $('#grid');
  if (!all.length) {
    grid.innerHTML = '<div class="empty" style="grid-column:1/-1"><h2>Aucun résultat</h2></div>';
    return;
  }
  gridChunk();
}

function gridChunk() {
  const grid = $('#grid');
  if (!grid) return;
  const all = filteredGames();
  const start = state.gridShown;
  const next = Math.min(start + 60, all.length);
  const frag = document.createDocumentFragment();
  for (let i = start; i < next; i++) frag.appendChild(cardEl(all[i]));
  grid.appendChild(frag);
  state.gridShown = next;

  const more = $('#grid-more');
  if (!more) return;
  if (next < all.length) {
    more.innerHTML = '<button class="btn ghost" id="load-more">Charger plus (' + (all.length - next) + ' restants)</button>';
    $('#load-more').addEventListener('click', gridChunk);
  } else {
    more.innerHTML = '<div class="grid-end">' + all.length + ' jeux affichés</div>';
  }
}

function renderLibrary() {
  const root = $('#view-library');
  const lib = state.library || [];
  if (!lib.length) {
    root.innerHTML = emptyHtml('Bibliothèque vide', 'Installe un jeu depuis le catalogue pour le retrouver ici.');
    return;
  }
  root.innerHTML = '<div class="page-head"><h1>Bibliothèque</h1></div><div style="padding:0 34px">' +
    lib.map((it, i) =>
      '<div class="dl-item">' +
        '<div class="grow"><h4>' + esc(it.title || it.slug) + '</h4>' +
        '<div class="dl-status">' + esc(it.installDir || '') + '</div></div>' +
        '<button class="btn" data-play="' + i + '">Jouer</button>' +
        '<button class="btn ghost" data-del="' + i + '">Supprimer</button>' +
      '</div>'
    ).join('') + '</div>';

  $$('[data-play]', root).forEach((b) => b.addEventListener('click', async () => {
    const it = lib[Number(b.dataset.play)];
    const r = await window.plain.game.launch(it.slug);
    if (r && r.ok === false) toast(r.error || 'Lancement impossible');
    else toast('Lancement de ' + (it.title || it.slug) + '...');
  }));

  $$('[data-del]', root).forEach((b) => b.addEventListener('click', async () => {
    const it = lib[Number(b.dataset.del)];
    await window.plain.game.uninstall(it.slug);
    await loadLibrary();
    renderInstalledSidebar();
    renderLibrary();
    toast('Jeu supprimé');
  }));
}

function renderDownloads() {
  const root = $('#view-downloads');
  const dl = (state.downloads || []).slice().sort((a, b) => {
    const ra = (a.rank == null ? 9999 : a.rank);
    const rb = (b.rank == null ? 9999 : b.rank);
    return ra - rb;
  });
  if (!dl.length) {
    root.innerHTML = emptyHtml('Aucun telechargement', 'Lance une installation depuis une fiche de jeu.');
    return;
  }
  root.innerHTML = '<div class="page-head"><h1>Telechargements</h1></div><div style="padding:0 34px">' +
    dl.map((j) => {
      const pct = Math.max(0, Math.min(100, Math.round(j.progress || 0)));
      const label = j.active
        ? (j.status === 'downloading' ? (pct + '%') : j.status)
        : ('file #' + (j.rank == null ? '?' : j.rank));
      return '<div class="dl-row">' +
        '<div style="flex:1;min-width:0">' +
          '<div class="dl-host">' + esc(j.title || j.slug) + ' <span style="opacity:.55">- ' + esc(label) + '</span></div>' +
          '<div class="dl-label">' + esc((j.host || '') + (j.error ? ' - ' + j.error : '')) + '</div>' +
          '<div style="height:6px;background:rgba(255,255,255,.08);border-radius:4px;margin-top:8px;overflow:hidden">' +
            '<div style="height:100%;width:' + pct + '%;background:#7c5cff;transition:width .15s"></div>' +
          '</div>' +
        '</div>' +
        (!j.active && j.status === 'pending' && j.rank !== 1
          ? '<button class="btn" data-pin="' + esc(j.slug) + '">Jouer en 1er</button>'
          : '') +
        '<button class="btn ghost" data-cancel="' + j.id + '">Annuler</button>' +
      '</div>';
    }).join('') +
  '</div>';
  $$('[data-cancel]', root).forEach((b) => b.addEventListener('click', async () => {
    await window.plain.download.cancel(Number(b.dataset.cancel));
  }));
  $$('[data-pin]', root).forEach((b) => b.addEventListener('click', async () => {
    await window.plain.download.pin(b.dataset.pin);
    toast('Passe en 1er : ' + b.dataset.pin);
  }));
}

/* ---------------- detail ---------------- */

function openDetail(slug) {
  const g = (state.catalog.games || []).find((x) => x.slug === slug);
  if (!g) return;
  state.detail = g;
  state.detailTab = 'apercu';
  state.view = 'detail';
  syncNav();
  renderCurrentView();
}

function renderDetail() {
  const g = state.detail;
  const root = $('#view-detail');
  if (!g) { root.innerHTML = emptyHtml('Jeu introuvable'); return; }

  const dlCount = g.downloads ? g.downloads.length : 0;

  root.innerHTML =
    '<div class="detail-backdrop" style="background-image:url(\'' + esc(coverOf(g)) + '\')"></div>' +
    '<div class="detail-head">' +
      '<div class="detail-cover"><img src="' + esc(coverOf(g)) + '" alt=""></div>' +
      '<div class="detail-info">' +
        '<h1>' + esc(g.title) + '</h1>' +
        '<div class="detail-sub">' +
          '<span>' + esc(g.source || '') + '</span>' +
          (g.size ? '<span>' + esc(g.size) + '</span>' : '') +
          (g.details && g.details.release_date ? '<span>' + esc(g.details.release_date) + '</span>' : '') +
          '<span>' + dlCount + ' lien' + (dlCount > 1 ? 's' : '') + '</span>' +
        '</div>' +
        '<div class="detail-actions">' +
          (g.downloads && g.downloads.length
            ? '<button class="btn" id="btn-install">Installer</button>' + '<button class="btn ghost" data-pin-detail="' + esc(g.slug) + '">Jouer en 1er</button>'
            : '<button class="btn ghost" disabled>Pas de lien</button>') +
          '<button class="btn ghost" id="btn-import">J\'ai déjà les fichiers</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="tabs">' +
      '<button class="tab ' + (state.detailTab === 'apercu' ? 'active' : '') + '" data-tab="apercu">Aperçu</button>' +
      '<button class="tab ' + (state.detailTab === 'medias' ? 'active' : '') + '" data-tab="medias">Médias</button>' +
      '<button class="tab ' + (state.detailTab === 'config' ? 'active' : '') + '" data-tab="config">Configuration</button>' +
      '<button class="tab ' + (state.detailTab === 'fichiers' ? 'active' : '') + '" data-tab="fichiers">Fichiers</button>' +
    '</div>' +
    '<div class="tab-body" id="tab-body"></div>';

  $$('.tab', root).forEach((b) => b.addEventListener('click', () => {
    state.detailTab = b.dataset.tab;
    renderDetail();
  }));

  const installBtn = $('#btn-install');
  if (installBtn) installBtn.addEventListener('click', () => startInstall(g));

  $('#btn-import').addEventListener('click', async () => {
    const r = await window.plain.game.importFolder();
    if (r && r.ok) { await loadLibrary(); renderInstalledSidebar(); toast('Jeu ajouté à la bibliothèque'); }
    else if (r && r.error) toast(r.error);
  });

  renderTabBody(g);
}

function renderTabBody(g) {
  const body = $('#tab-body');
  if (state.detailTab === 'apercu') {
    body.innerHTML = '<p>' + esc(g.description || 'Pas de description.') + '</p>';
  } else if (state.detailTab === 'medias') {
    const shots = g.screenshots || [];
    body.innerHTML = shots.length
      ? '<div class="shots">' + shots.map((s) => '<img src="' + esc(s) + '" alt="">').join('') + '</div>'
      : '<p>Pas de médias.</p>';
  } else if (state.detailTab === 'config') {
    const req = g.requirements || {};
    const min = req.minimum || {};
    const rec = req.recommended || {};
    const rows = [
      ['Système', min.os, rec.os],
      ['Processeur', min.cpu, rec.cpu],
      ['RAM', min.ram, rec.ram],
      ['Carte graphique', min.gpu, rec.gpu],
      ['Stockage', min.storage, rec.storage],
    ];
    body.innerHTML =
      '<h3>Minimum</h3><div class="spec-grid">' +
      rows.map((r) => '<div class="k">' + r[0] + '</div><div>' + esc(r[1] || '—') + '</div>').join('') +
      '</div><h3>Recommandé</h3><div class="spec-grid">' +
      rows.map((r) => '<div class="k">' + r[0] + '</div><div>' + esc(r[2] || '—') + '</div>').join('') +
      '</div>';
  } else if (state.detailTab === 'fichiers') {
    const dls = g.downloads || [];
    if (!dls.length) { body.innerHTML = '<p>Pas de lien de téléchargement.</p>'; return; }
    body.innerHTML = dls.map((d, i) =>
      '<div class="dl-row">' +
        '<div><div class="dl-host">' + esc(d.host || 'lien') + '</div>' +
        '<div class="dl-label">' + esc(d.label || d.url) + '</div></div>' +
        '<button class="btn" data-dl="' + i + '">Télécharger</button>' +
      '</div>'
    ).join('');
    $$('[data-dl]', body).forEach((b) => b.addEventListener('click', async () => {
      const d = dls[Number(b.dataset.dl)];
      await startInstall(g, d);
    }));
  }
}

async function startInstall(g, d) {
  const list = g.downloads || [];
  if (!list.length) { toast('Aucun lien disponible'); return; }
  const pick = d || list.slice().sort((a, b) => hostRank(b.host) - hostRank(a.host))[0];
  const job = await window.plain.download.start({
    slug: g.slug,
    title: g.title,
    url: pick.url,
    host: pick.host,
  });
  state.downloads.push(job);
  state.view = 'downloads';
  syncNav();
  renderCurrentView();
  toast('Téléchargement lancé : ' + g.title);
}

function hostRank(host) {
  const h = String(host || '').toLowerCase();
  if (h.includes('pixeldrain')) return 100;
  if (h.includes('dropbox')) return 90;
  if (h.includes('gofile')) return 80;
  if (h.includes('mediafire')) return 70;
  if (h.includes('kraken')) return 60;
  if (h.includes('workupload')) return 60;
  return 10;
}

/* ---------------- downloads events ---------------- */

function bindDownloads() {
  window.plain.download.on((ev) => {
    const j = ev.job;
    if (!j) return;
    const idx = state.downloads.findIndex((x) => x.id === j.id);
    if (idx >= 0) state.downloads[idx] = j;
    else state.downloads.push(j);
    if (state.view === 'downloads') renderDownloads();
    if (ev.event === 'done') {
      loadLibrary().then(renderInstalledSidebar);
      toast('Installation terminée : ' + j.title);
    }
    if (ev.event === 'error') toast('Erreur : ' + (j.error || 'téléchargement'), 5000);
  });
}

/* ---------------- init ---------------- */

async function init() {
  bindChrome();
  bindDownloads();
  bindScrape();
  await reloadAll();

  try {
    const s = await window.plain.scrape.state();
    if (s && s.running) {
      state.boot.done = s.done || 0;
      state.boot.total = s.total || 2800;
      state.boot.startedAt = Date.now();
      showBoot();
    }
  } catch (e) {}
}

document.addEventListener('DOMContentLoaded', init);


/* pin-delegated */
document.addEventListener('click', async (ev) => {
  const t = (ev.target && ev.target.closest) ? ev.target.closest('[data-pin-detail]') : null;
  if (!t) return;
  const slug = t.getAttribute('data-pin-detail');
  const games = (state && state.catalog && state.catalog.games) || [];
  const g = games.find((x) => x.slug === slug);
  if (!g) return;
  const queued = (state.downloads || []).find(
    (j) => j.slug === slug && j.status !== 'done' && j.status !== 'error'
  );
  if (queued) {
    await window.plain.download.pin(slug);
    toast('Priorite : ' + g.title);
    return;
  }
  const dls = g.downloads || [];
  if (!dls.length) { toast('Pas de lien pour ce jeu'); return; }
  const pick = dls.slice().sort((a, b) => hostRank(b.host) - hostRank(a.host))[0];
  await window.plain.download.start({
    slug: g.slug, title: g.title, url: pick.url, host: pick.host, pin: true,
  });
  toast('Telechargement prioritaire : ' + g.title);
});
