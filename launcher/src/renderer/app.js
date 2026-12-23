// language: JavaScript (Renderer), file: launcher/src/renderer/app.js
// State + routing + render. Vanilla JS — pas de framework.

const S = {
  catalog: { games: [], count: 0, scraped_at: null },
  library: [],
  jobs: new Map(),
  view: 'home',
  slug: null,
  tab: 'apercu',
  history: [],
  historyIdx: -1,
  search: '',
  filter: 'all',
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const el = (tag, attrs = {}, ...children) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null) continue;
    e.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return e;
};

const fmtBytes = (b) => {
  if (!b) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(b) / Math.log(1024));
  return `${(b / Math.pow(1024, i)).toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
};
const parseSize = (s) => {
  if (!s) return 0;
  const m = /([\d.]+)\s*(B|KB|MB|GB|TB|Go|Mo)/i.exec(s);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  const u = (m[2] || '').toLowerCase();
  const map = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4, go: 1024 ** 3, mo: 1024 ** 2 };
  return n * (map[u] || 1);
};

// ── routing ────────────────────────────────────────────────────────
function go(view, opts = {}) {
  if (S.historyIdx < S.history.length - 1) {
    S.history = S.history.slice(0, S.historyIdx + 1);
  }
  S.history.push({ view, slug: opts.slug || null });
  S.historyIdx = S.history.length - 1;
  S.view = view;
  if (opts.slug !== undefined) S.slug = opts.slug;
  if (opts.tab) S.tab = opts.tab;
  render();
}
function goBack() {
  if (S.historyIdx <= 0) return;
  S.historyIdx--;
  const h = S.history[S.historyIdx];
  S.view = h.view; S.slug = h.slug;
  render();
}
function goForward() {
  if (S.historyIdx >= S.history.length - 1) return;
  S.historyIdx++;
  const h = S.history[S.historyIdx];
  S.view = h.view; S.slug = h.slug;
  render();
}

// ── helpers ────────────────────────────────────────────────────────
function gameBySlug(slug) { return S.catalog.games.find(g => g.slug === slug); }
function isInstalled(slug) { return S.library.some(x => x.slug === slug); }
function jobForSlug(slug) {
  for (const j of S.jobs.values()) if (j.slug === slug && j.state !== 'done' && j.state !== 'error' && j.state !== 'canceled') return j;
  return null;
}
function groupHosts(downloads) {
  const groups = new Map();
  for (const d of downloads) {
    const key = d.host || 'unknown';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(d);
  }
  for (const [h, arr] of groups) {
    arr.sort((a, b) => partNum(a.label) - partNum(b.label));
  }
  return [...groups.entries()].map(([host, items]) => ({ host, items }));
}
function partNum(label) {
  const m = /(?:part|pt|p)[\s._-]*(\d+)/i.exec(label || '');
  return m ? parseInt(m[1], 10) : 0;
}
function hostRank(host) {
  const h = (host || '').toLowerCase();
  if (h.includes('pixeldrain')) return 100;
  if (h.includes('dropbox')) return 90;
  if (h.includes('gofile')) return 80;
  if (h.includes('mediafire')) return 70;
  if (h.includes('kraken')) return 60;
  if (h.includes('workupload')) return 60;
  return 10;
}
function filterGames(games) {
  const q = S.search.toLowerCase().trim();
  let list = games;
  if (q) list = list.filter(g => g.title.toLowerCase().includes(q));
  if (S.filter === 'small') list = list.filter(g => parseSize(g.size) > 0 && parseSize(g.size) < 10 * 1024 ** 3);
  if (S.filter === 'installed') list = list.filter(g => isInstalled(g.slug));
  return list;
}

// ── init ───────────────────────────────────────────────────────────
async function init() {
  S.catalog = await window.plain.catalog.get();
  S.library = await window.plain.library.list();
  const jobs = await window.plain.downloads.list();
  for (const j of jobs) S.jobs.set(j.id, j);
  render();
  bindChrome();
  window.plain.on('download:event', onDownloadEvent);
}

function bindChrome() {
  $('#btn-back').onclick = goBack;
  $('#btn-forward').onclick = goForward;
  $('#btn-min').onclick = () => window.plain.window.min();
  $('#btn-max').onclick = () => window.plain.window.max();
  $('#btn-close').onclick = () => window.plain.window.close();
  $('#search-input').addEventListener('input', e => { S.search = e.target.value; render(); });
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
      e.preventDefault(); $('#search-input').focus(); $('#search-input').select();
    }
    if (e.key === 'Escape') { closeModal(); }
  });
  $$('.nav-item').forEach(a => a.onclick = () => {
    $$('.nav-item').forEach(x => x.classList.remove('active'));
    a.classList.add('active');
    go(a.dataset.route);
  });
}

function onDownloadEvent(ev) {
  if (ev.job) S.jobs.set(ev.job.id, ev.job);
  if (ev.event === 'job:done') {
    toast(`✓ ${ev.job.title} installé`, 'ok');
    window.plain.library.list().then(lib => { S.library = lib; renderSidebarInstalled(); render(); });
  } else if (ev.event === 'job:error') {
    toast(`✗ ${ev.job.title} : ${ev.error}`, 'err');
  }
  renderDownloadsBar();
  if (S.view === 'downloads' || S.view === 'detail') render();
}

// ── render dispatch ────────────────────────────────────────────────
function render() {
  const main = $('#main');
  main.innerHTML = '';
  if (S.catalog.games.length === 0) return renderEmpty(main);
  if (S.view === 'home') return renderHome(main);
  if (S.view === 'browse') return renderBrowse(main);
  if (S.view === 'library') return renderLibrary(main);
  if (S.view === 'downloads') return renderDownloadsPage(main);
  if (S.view === 'detail') return renderDetail(main);
  renderSidebarInstalled();
  renderDownloadsBar();
}

function renderEmpty(main) {
  main.append(el('div', { class: 'empty' },
    el('h2', {}, 'Aucun catalogue chargé'),
    el('p', {}, 'Place catalog.json dans %APPDATA%/PLAIN-CONSOLE/ ou génère-le avec ', el('code', {}, 'scripts/scrape_catalog.py'))
  ));
  renderSidebarInstalled();
  renderDownloadsBar();
}

// ── home ───────────────────────────────────────────────────────────
function renderHome(main) {
  const featured = S.catalog.games[0];
  const recent = [...S.catalog.games].slice(0, 20);
  const installed = S.catalog.games.filter(g => isInstalled(g.slug)).slice(0, 10);

  const hero = el('div', { class: 'hero' },
    el('div', { class: 'hero-bg', style: `background-image:url('${featured.cover}')` }),
    el('div', { class: 'hero-content' },
      el('div', { class: 'hero-tag' }, 'PC · WINDOWS'),
      el('div', { class: 'hero-title' }, featured.title),
      el('div', { class: 'hero-meta' }, [featured.size, ...(featured.details?.genres || []), featured.details?.version].filter(Boolean).join(' · ')),
      el('div', { class: 'hero-actions' },
        el('button', { class: 'btn-primary', onclick: () => go('detail', { slug: featured.slug }) }, '▶ Voir'),
        el('button', { class: 'btn-secondary', onclick: () => go('browse') }, 'Parcourir')
      )
    )
  );

  const chips = el('div', { class: 'chips' },
    ...[['all', `Tous les jeux (${S.catalog.games.length})`], ['installed', `Installés (${S.library.length})`], ['small', 'Moins de 10 GB']].map(([f, label]) =>
      el('button', { class: 'chip' + (S.filter === f ? ' active' : ''), onclick: () => { S.filter = f; render(); } }, label)
    )
  );

  const rowRecent = el('div', { class: 'section' },
    el('div', { class: 'section-head' },
      el('div', {}, el('span', { class: 'section-title' }, 'Catalogue'), el('span', { class: 'section-sub' }, `${S.catalog.games.length} jeux`))
    ),
    el('div', { class: 'row-scroll' }, ...recent.map(gameCard))
  );

  main.append(hero, chips, rowRecent);
  renderSidebarInstalled();
  renderDownloadsBar();
}

function gameCard(g) {
  return el('div', { class: 'game-card', onclick: () => go('detail', { slug: g.slug }) },
    el('img', { src: g.cover, alt: g.title, loading: 'lazy' }),
    el('div', { class: 'game-card-title' }, g.title),
    el('div', { class: 'game-card-meta' }, [g.size, g.details?.version].filter(Boolean).join(' · '))
  );
}

// ── browse ─────────────────────────────────────────────────────────
function renderBrowse(main) {
  const games = filterGames(S.catalog.games);
  main.append(
    el('div', { class: 'chips' },
      ...[['all', 'Tous'], ['small', 'Moins de 10 GB'], ['installed', 'Installés']].map(([f, label]) =>
        el('button', { class: 'chip' + (S.filter === f ? ' active' : ''), onclick: () => { S.filter = f; render(); } }, label)
      ),
      el('span', { style: 'margin-left:auto;color:var(--text-dim);font-size:12px' }, `${games.length} résultats`)
    ),
    el('div', { class: 'grid' }, ...games.map(gameCard))
  );
  renderSidebarInstalled();
  renderDownloadsBar();
}

// ── library ────────────────────────────────────────────────────────
function renderLibrary(main) {
  const games = S.library.map(entry => gameBySlug(entry.slug) || entry);
  if (!S.library.length) {
    main.append(el('div', { class: 'empty' },
      el('h2', {}, 'Bibliothèque vide'),
      el('p', {}, 'Installe un jeu depuis Parcourir pour le voir ici.')
    ));
  } else {
    main.append(el('div', { class: 'section' },
      el('div', { class: 'section-head' }, el('div', { class: 'section-title' }, 'Installés')),
      el('div', { class: 'grid' }, ...S.library.map(entry => {
        const g = gameBySlug(entry.slug);
        return el('div', { class: 'game-card', onclick: () => go('detail', { slug: entry.slug }) },
          el('img', { src: g?.cover || '', alt: entry.title }),
          el('div', { class: 'game-card-title' }, entry.title),
          el('div', { class: 'game-card-meta' }, '✓ Installé')
        );
      }))
    ));
  }
  renderSidebarInstalled();
  renderDownloadsBar();
}

// ── downloads page ─────────────────────────────────────────────────
function renderDownloadsPage(main) {
  const jobs = [...S.jobs.values()].reverse();
  if (!jobs.length) {
    main.append(el('div', { class: 'empty' },
      el('h2', {}, 'Aucun téléchargement'),
      el('p', {}, 'Lance une installation depuis la fiche d\'un jeu.')
    ));
  } else {
    main.append(el('div', { class: 'section' },
      el('div', { class: 'section-title', style: 'margin-bottom:16px' }, 'Téléchargements'),
      ...jobs.map(j => {
        const totalBytes = j.parts.reduce((s, p) => s + (p.total || 0), 0);
        const gotBytes = j.parts.reduce((s, p) => s + (p.received || 0), 0);
        const pct = totalBytes ? Math.round((gotBytes / totalBytes) * 100) : 0;
        const donePct = j.state === 'extracting' ? j.extractPercent : (j.state === 'done' ? 100 : pct);
        return el('div', { class: 'dl-job', style: 'min-width:auto;margin-bottom:10px' },
          el('div', { class: 'dl-job-head' },
            el('div', { class: 'dl-job-title' }, j.title),
            el('span', { style: 'font-size:11px;color:var(--text-dim);text-transform:uppercase' }, j.state)
          ),
          el('div', { class: 'dl-job-meta' }, `${j.host} · ${fmtBytes(gotBytes)} / ${fmtBytes(totalBytes)}`),
          el('div', { class: 'dl-progress' }, el('div', { class: 'dl-progress-bar', style: `width:${donePct}%` })),
          el('div', { class: 'dl-job-actions' },
            j.state === 'downloading' && el('button', { onclick: () => window.plain.downloads.cancel(j.id) }, 'Annuler')
          )
        );
      })
    ));
  }
  renderSidebarInstalled();
  renderDownloadsBar();
}

// ── detail ─────────────────────────────────────────────────────────
function renderDetail(main) {
  const g = gameBySlug(S.slug);
  if (!g) { main.append(el('div', { class: 'empty' }, el('h2', {}, 'Jeu introuvable'))); return; }

  const installed = isInstalled(g.slug);
  const job = jobForSlug(g.slug);
  const hostGroups = groupHosts(g.downloads);

  // backdrop
  const backdrop = el('div', { class: 'detail-backdrop' },
    el('div', { class: 'detail-backdrop-bg', style: `background-image:url('${g.cover}')` }),
    el('div', { class: 'detail-head' },
      el('div', { class: 'detail-title' }, g.title),
      el('div', { class: 'detail-chips' },
        ...(g.details?.genres || []).map(gen => el('span', { class: 'detail-chip' }, gen)),
        g.details?.developer && el('span', { class: 'detail-chip' }, g.details.developer),
        g.details?.release_date && el('span', { class: 'detail-chip' }, g.details.release_date),
        g.details?.platform && el('span', { class: 'detail-chip' }, g.details.platform)
      ),
      el('div', { class: 'detail-cta-row' },
        !installed && !job && hostGroups.length > 0 && el('button', {
          class: 'btn-primary',
          onclick: () => openHostPicker(g, hostGroups),
        }, '⬇ Installer', g.size ? ` · ${g.size}` : ''),
        !installed && !job && hostGroups.length === 0 && el('button', {
          class: 'btn-primary',
          onclick: () => { window.plain.shell.open(g.url); toast('Ouvre la page du jeu, télécharge le dossier, puis "Importer dossier"', 'info'); },
        }, '🌐 Ouvrir la page'),
        installed && el('button', {
          class: 'btn-primary',
          onclick: async () => {
            try {
              await window.plain.launch(g.slug);
              toast(`▶ Lancement de ${g.title}`, 'ok');
            } catch (e) { toast(`✗ ${e.message || e}`, 'err'); }
          },
        }, '▶ Jouer'),
        installed && el('button', {
          class: 'btn-secondary',
          onclick: () => { const entry = S.library.find(x => x.slug === g.slug); window.plain.library.remove(g.slug).then(() => { S.library = S.library.filter(x => x.slug !== g.slug); render(); toast('Retiré de la bibliothèque (fichiers conservés)'); }); },
        }, 'Retirer'),
        job && el('button', { class: 'btn-primary', disabled: true }, job.state === 'extracting' ? `Extraction ${job.extractPercent}%` : 'Téléchargement…'),
        hostGroups.length > 0 && el('button', {
          class: 'btn-secondary',
          onclick: () => openHostPicker(g, hostGroups, true),
        }, 'Choisir un serveur')
      ),
      el('div', { class: 'detail-banner' },
        g.details?.version && el('div', { class: 'info-col' },
          el('span', { class: 'info-col-label' }, 'Version'),
          el('span', { class: 'info-col-value' }, g.details.version)),
        g.size && el('div', { class: 'info-col' },
          el('span', { class: 'info-col-label' }, 'Taille'),
          el('span', { class: 'info-col-value' }, g.size)),
        g.source && el('div', { class: 'info-col' },
          el('span', { class: 'info-col-label' }, 'Source'),
          el('span', { class: 'info-col-value' }, g.source)),
        hostGroups.length > 0 && el('div', { class: 'info-col' },
          el('span', { class: 'info-col-label' }, 'Serveurs'),
          el('span', { class: 'info-col-value' }, `${hostGroups.length}`)),
        el('div', { class: 'info-col' },
          el('span', { class: 'info-col-label' }, 'Statut'),
          el('span', { class: `info-col-value ${installed ? 'green' : ''}` }, installed ? '✓ Installé' : (job ? '… en cours' : 'Disponible')))
      )
    )
  );

  // tabs
  const tabs = el('div', { class: 'tabs' },
    ...[['apercu', 'Aperçu'], ['medias', `Médias ${g.screenshots.length}`], ['config', 'Configuration'], ['fichiers', `Fichiers ${hostGroups.length}`]]
      .map(([id, label]) =>
        el('button', { class: 'tab' + (S.tab === id ? ' active' : ''), onclick: () => { S.tab = id; render(); } }, label)
      )
  );

  // tab content
  let bodyContent;
  if (S.tab === 'apercu') bodyContent = renderTabApercu(g);
  else if (S.tab === 'medias') bodyContent = renderTabMedias(g);
  else if (S.tab === 'config') bodyContent = renderTabConfig(g);
  else bodyContent = renderTabFichiers(g, hostGroups);

  const body = el('div', { class: 'detail-body' },
    el('div', { class: 'detail-main' }, ...bodyContent),
    renderHwPanel(g)
  );

  main.append(backdrop, tabs, body);
  renderSidebarInstalled();
  renderDownloadsBar();
}

function renderTabApercu(g) {
  const parts = [];
  if (g.description) {
    const chunks = g.description.split(/(?<=\.)\s+(?=[A-ZÉÈ])/).slice(0, 40);
    const text = chunks.join(' ');
    parts.push(el('p', {}, text));
  }
  if (g.screenshots.length) {
    parts.push(el('h3', {}, `Captures (${g.screenshots.length})`));
    parts.push(el('div', { class: 'shots' },
      ...g.screenshots.slice(0, 8).map(s => el('img', { src: s, loading: 'lazy', onclick: () => window.plain.shell.open(s) }))
    ));
  }
  return parts;
}
function renderTabMedias(g) {
  if (g.trailer) {
    return [
      el('h3', {}, 'Trailer'),
      el('iframe', { src: g.trailer, width: '100%', height: '420', allowfullscreen: 'true', style: 'border-radius:8px;border:0' }),
      el('h3', {}, `Captures (${g.screenshots.length})`),
      el('div', { class: 'shots' }, ...g.screenshots.map(s => el('img', { src: s, loading: 'lazy' })))
    ];
  }
  return [
    el('h3', {}, `Captures (${g.screenshots.length})`),
    el('div', { class: 'shots' }, ...g.screenshots.map(s => el('img', { src: s, loading: 'lazy' })))
  ];
}
function renderTabConfig(g) {
  const rows = [
    ['Développeur', g.details?.developer],
    ['Éditeur', g.details?.publisher],
    ['Date de sortie', g.details?.release_date],
    ['Genres', (g.details?.genres || []).join(', ')],
    ['Plateforme', g.details?.platform],
    ['Langues', g.details?.language],
    ['Version', g.details?.version],
    ['DRM', g.details?.drm],
    ['Taille', g.size],
  ].filter(([, v]) => v);
  const req = g.requirements || {};
  const min = req.minimum || {};
  const rec = req.recommended || {};
  const reqRow = (label, v) => v ? el('div', { class: 'hw-req-row' },
    el('span', {}, label), el('span', { class: 'hw-req-val' }, v)) : null;
  return [
    el('h3', {}, 'Détails'),
    el('div', { class: 'hw-req' }, ...rows.map(([k, v]) => reqRow(k, v))),
    Object.keys(min).length && [
      el('h3', {}, 'Configuration minimale'),
      el('div', { class: 'hw-req' },
        reqRow('OS', min.os), reqRow('CPU', min.cpu), reqRow('RAM', min.ram),
        reqRow('GPU', min.gpu), reqRow('Stockage', min.storage), reqRow('DirectX', min.directx))
    ],
    Object.keys(rec).length && [
      el('h3', {}, 'Configuration recommandée'),
      el('div', { class: 'hw-req' },
        reqRow('OS', rec.os), reqRow('CPU', rec.cpu), reqRow('RAM', rec.ram),
        reqRow('GPU', rec.gpu), reqRow('Stockage', rec.storage), reqRow('DirectX', rec.directx))
    ],
  ].flat().filter(Boolean);
}
function renderTabFichiers(g, hostGroups) {
  if (!hostGroups.length) return [el('p', { style: 'color:var(--text-mute)' }, 'Aucun lien de téléchargement dans le catalogue.')];
  return [
    el('h3', {}, 'Serveurs de téléchargement'),
    ...hostGroups.sort((a, b) => hostRank(b.host) - hostRank(a.host)).map(group =>
      el('div', { style: 'background:var(--bg-card);border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:10px' },
        el('div', { style: 'display:flex;justify-content:space-between;align-items:center;margin-bottom:8px' },
          el('div', { style: 'font-weight:600' }, group.host),
          el('div', { style: 'font-size:11px;color:var(--text-mute)' }, `${group.items.length} lien${group.items.length > 1 ? 's' : ''}`)
        ),
        ...group.items.map(it => el('div', { style: 'display:flex;gap:8px;padding:6px 0;border-top:1px solid var(--border)' },
          el('span', { style: 'flex:1;font-size:12px;color:var(--text-mute)' }, it.label || 'Download'),
          el('button', { class: 'btn-ghost', onclick: () => window.plain.shell.open(it.url) }, '🌐 Ouvrir')
        ))
      )
    )
  ];
}

function renderHwPanel(g) {
  const req = g.requirements?.minimum || {};
  const rec = g.requirements?.recommended || {};
  const fmtRow = (label, v) => el('div', { class: 'hw-req-row' },
    el('span', {}, label), el('span', { class: 'hw-req-val' }, v || '—'));
  const hasMin = Object.keys(req).length > 0;

  return el('div', { class: 'hw-panel' },
    el('div', { class: 'hw-title' }, 'Est-ce que ça tourne ?'),
    hasMin && el('div', { class: 'hw-status ok' },
      el('div', { class: 'dot' }, '✓'),
      el('div', {},
        el('div', { style: 'font-weight:600;font-size:12px' }, 'Configuration fournie'),
        el('div', { style: 'font-size:11px;color:var(--text-mute)' }, 'Vérifie manuellement ci-dessous'))
    ),
    el('div', { class: 'hw-req' },
      fmtRow('OS', req.os), fmtRow('CPU', req.cpu), fmtRow('RAM', req.ram),
      fmtRow('GPU', req.gpu), fmtRow('Stockage', req.storage)
    ),
    Object.keys(rec).length > 0 && el('div', { style: 'margin-top:16px;padding-top:16px;border-top:1px solid var(--border)' },
      el('div', { style: 'font-size:11px;color:var(--text-dim);margin-bottom:8px;text-transform:uppercase;letter-spacing:.5px' }, 'Recommandé'),
      el('div', { class: 'hw-req' },
        fmtRow('CPU', rec.cpu), fmtRow('RAM', rec.ram), fmtRow('GPU', rec.gpu))
    )
  );
}

// ── sidebar installed list ─────────────────────────────────────────
function renderSidebarInstalled() {
  $('#installed-count').textContent = S.library.length;
  const root = $('#installed-list');
  root.innerHTML = '';
  for (const entry of S.library) {
    const g = gameBySlug(entry.slug);
    root.append(el('div', { class: 'installed-row', onclick: () => go('detail', { slug: entry.slug }) },
      el('img', { src: g?.cover || '', alt: '' }),
      el('div', { class: 'installed-row-name' }, entry.title)
    ));
  }
}

// ── download bar (bottom-right) ────────────────────────────────────
function renderDownloadsBar() {
  const root = $('#download-bar-root');
  root.innerHTML = '';
  const active = [...S.jobs.values()].filter(j =>
    j.state === 'downloading' || j.state === 'extracting' || j.state === 'resolving' || j.state === 'pending');
  if (!active.length) return;

  const bar = el('div', { class: 'downloads-bar' });
  for (const j of active) {
    const totalBytes = j.parts.reduce((s, p) => s + (p.total || 0), 0);
    const gotBytes = j.parts.reduce((s, p) => s + (p.received || 0), 0);
    const pct = totalBytes ? Math.round((gotBytes / totalBytes) * 100) : 0;
    const doingExtract = j.state === 'extracting';
    const currentPart = j.parts.find(p => p.status === 'downloading') || j.parts.find(p => p.status === 'pending') || j.parts[0];
    const speed = currentPart?.speed || 0;

    bar.append(el('div', { class: 'dl-job' },
      el('div', { class: 'dl-job-head' },
        el('div', { class: 'dl-job-title' }, j.title),
        el('button', { class: 'btn-ghost', style: 'padding:2px 6px', onclick: () => { S.jobs.delete(j.id); renderDownloadsBar(); } }, '✕')
      ),
      el('div', { class: 'dl-job-meta' },
        doingExtract
          ? `Extraction ${j.extractPercent}%`
          : `${j.host} · ${fmtBytes(gotBytes)} / ${fmtBytes(totalBytes)} · ${fmtBytes(speed)}/s`
      ),
      el('div', { class: 'dl-progress' },
        el('div', { class: 'dl-progress-bar', style: `width:${doingExtract ? j.extractPercent : pct}%` })
      ),
      el('div', { class: 'dl-job-actions' },
        !doingExtract && el('button', { onclick: () => window.plain.downloads.cancel(j.id) }, 'Annuler')
      )
    ));
  }
  root.append(bar);
}

// ── host picker modal ──────────────────────────────────────────────
let _modal = null;
function openHostPicker(g, hostGroups, force = false) {
  const sorted = [...hostGroups].sort((a, b) => hostRank(b.host) - hostRank(a.host));
  const inner = el('div', { class: 'modal' },
    el('h2', {}, force ? 'Choisir un serveur' : `Installer ${g.title}`),
    el('p', {}, sorted.length > 1 ? 'Sélectionne le serveur de téléchargement.' : 'Un seul serveur disponible.'),
    el('div', { class: 'host-list' },
      ...sorted.map((group, i) => {
        const recommended = i === 0;
        return el('button', {
          class: `host-btn${recommended ? ' recommended' : ''}`,
          onclick: () => startInstall(g, group, inner),
        },
          el('div', {},
            el('div', { class: 'host-name' }, group.host),
            el('div', { class: 'host-meta' }, `${group.items.length} partie${group.items.length > 1 ? 's' : ''}`)
          ),
          recommended && el('span', { class: 'host-badge' }, 'recommandé')
        );
      }),
      el('button', {
        class: 'host-btn',
        onclick: () => { closeModal(); window.plain.library.importFolder(g.slug).then(res => { if (res.ok) { toast('✓ Importé', 'ok'); window.plain.library.list().then(l => { S.library = l; render(); }); } else toast(`✗ ${res.error || res}`, 'err'); }); },
      },
        el('div', {},
          el('div', { class: 'host-name' }, 'J\'ai déjà les fichiers'),
          el('div', { class: 'host-meta' }, 'Importer un dossier existant')
        ),
        el('span', { class: 'host-badge', style: 'background:var(--bg-elev);color:var(--text-mute);border:1px solid var(--border)' }, 'manuel')
      )
    ),
    el('div', { style: 'margin-top:14px;text-align:right' },
      el('button', { class: 'btn-ghost', onclick: closeModal }, 'Annuler')
    )
  );
  _modal = el('div', { class: 'modal-overlay', onclick: (e) => { if (e.target.classList.contains('modal-overlay')) closeModal(); } }, inner);
  $('#modal-root').append(_modal);
}
function closeModal() { if (_modal) { _modal.remove(); _modal = null; } }

async function startInstall(g, group, modalEl) {
  const status = el('div', { class: 'host-error' }, 'Résolution des liens…');
  modalEl.querySelector('.modal').append(status);
  try {
    // pre-resolve to check host works
    for (const it of group.items) {
      const res = await window.plain.hosts.resolve(it.url);
      if (!res.ok) {
        status.textContent = `✗ ${it.label || 'lien'}: ${res.error}`;
        return;
      }
    }
    status.textContent = '';
    closeModal();
    const { jobId } = await window.plain.install({
      slug: g.slug,
      title: g.title,
      hostName: group.host,
      downloads: group.items,
    });
    toast('Téléchargement lancé', 'ok');
  } catch (e) {
    status.textContent = `✗ ${e.message || e}`;
  }
}

// ── toast ──────────────────────────────────────────────────────────
function toast(msg, kind = '') {
  const t = el('div', { class: `toast ${kind}` }, msg);
  $('#toast-root').append(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; }, 3000);
  setTimeout(() => t.remove(), 3400);
}

init();
