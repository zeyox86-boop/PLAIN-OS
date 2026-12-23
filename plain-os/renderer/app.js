// Renderer — reads catalog.json via IPC, renders grid + detail.

const state = {
  games: [],
  filter: '',
  selectedSlug: null,
};

function el(tag, cls, txt) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt != null) e.textContent = txt;
  return e;
}

function norm(s) {
  return (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function filtered() {
  const q = norm(state.filter);
  if (!q) return state.games;
  return state.games.filter((g) => {
    const hay = norm(
      [g.title, g.source, ...(g.details?.genres || [])].join(' '),
    );
    return hay.includes(q);
  });
}

function renderGrid() {
  const grid = document.getElementById('grid');
  grid.innerHTML = '';
  for (const g of filtered()) {
    const card = el('div', 'card');
    if (g.slug === state.selectedSlug) card.classList.add('selected');

    const cover = el('div', 'cover');
    if (g.cover) {
      cover.style.backgroundImage = `url("${g.cover}")`;
    } else {
      cover.textContent = 'no cover';
    }
    card.appendChild(cover);

    const meta = el('div', 'meta');
    meta.appendChild(el('div', 'title', g.title || g.slug || '?'));
    meta.appendChild(el('div', 'tag', (g.source || '').toUpperCase()));
    card.appendChild(meta);

    card.addEventListener('click', () => selectGame(g.slug));
    grid.appendChild(card);
  }
  document.getElementById('count').textContent =
    `${filtered().length} / ${state.games.length} games`;
}

function renderDetail() {
  const detail = document.getElementById('detail');
  const g = state.games.find((x) => x.slug === state.selectedSlug);
  if (!g) {
    detail.innerHTML = '';
    detail.appendChild(el('p', 'dim', 'Sélectionne un jeu'));
    return;
  }

  detail.innerHTML = '';

  if (g.cover) {
    const img = el('img', 'cover');
    img.src = g.cover;
    img.alt = g.title || '';
    detail.appendChild(img);
  }

  const h2 = el('h2', null, g.title || g.slug);
  detail.appendChild(h2);

  const meta = [
    g.source?.toUpperCase(),
    g.details?.developer,
    g.details?.publisher,
    g.details?.release_date,
  ].filter(Boolean).join(' · ');
  detail.appendChild(el('div', 'dim', meta));

  if (g.description) {
    detail.appendChild(el('div', 'k', 'Description'));
    detail.appendChild(el('div', 'v', g.description));
  }

  if (g.details?.genres?.length) {
    detail.appendChild(el('div', 'k', 'Genres'));
    detail.appendChild(el('div', 'v', g.details.genres.join(', ')));
  }

  if (g.size) {
    detail.appendChild(el('div', 'k', 'Size'));
    detail.appendChild(el('div', 'v', g.size));
  }

  if (g.requirements?.minimum && Object.keys(g.requirements.minimum).length) {
    detail.appendChild(el('div', 'k', 'Requirements (min)'));
    const rows = Object.entries(g.requirements.minimum)
      .map(([k, v]) => `${k}: ${v}`).join('\n');
    const v = el('div', 'v', rows);
    v.style.whiteSpace = 'pre-wrap';
    detail.appendChild(v);
  }

  if (g.url) {
    const btn = el('button', 'btn', 'Ouvrir la page source ↗');
    btn.addEventListener('click', () => window.plc.openExternal(g.url));
    detail.appendChild(document.createElement('br'));
    detail.appendChild(btn);
  }

  const dlWrap = el('div', 'k', 'Downloads');
  detail.appendChild(dlWrap);
  if (g.downloads?.length) {
    for (const dl of g.downloads) {
      const a = el('a', null, `${dl.host || '?'} — ${dl.label || ''}`);
      a.href = dl.url;
      a.addEventListener('click', (ev) => {
        ev.preventDefault();
        window.plc.openExternal(dl.url);
      });
      a.style.display = 'block';
      a.style.marginBottom = '4px';
      detail.appendChild(a);
    }
  } else {
    detail.appendChild(el('div', 'dim', '(none)'));
  }
}

function selectGame(slug) {
  state.selectedSlug = slug;
  renderGrid();
  renderDetail();
}

async function boot() {
  try {
    const v = await window.plc.version();
    document.getElementById('version').textContent = `v${v}`;
  } catch (_) { /* ignore */ }

  const { data, path, error, note } = await window.plc.loadCatalog();
  if (error) {
    document.getElementById('status').textContent = `catalog error: ${error}`;
  } else if (note) {
    document.getElementById('status').textContent = note;
  }
  document.getElementById('catalog-path').textContent = path || '';

  state.games = Array.isArray(data?.games) ? data.games : [];
  if (state.games.length) {
    state.selectedSlug = state.games[0].slug || null;
    document.getElementById('status').textContent = 'ready';
  } else {
    document.getElementById('status').textContent =
      'empty — place catalog.json beside the exe or in %APPDATA%/PLAIN-CONSOLE';
  }
  renderGrid();
  renderDetail();
}

document.getElementById('search').addEventListener('input', (e) => {
  state.filter = e.target.value;
  renderGrid();
});

boot();// language: JavaScript, file: plain-os/renderer/app.js, target: Electron Renderer
// Note : ce fichier est chargé par index.html. Il utilise window.api (exposé par preload.js)

const grid = document.getElementById('games-grid') || document.getElementById('app');
const searchInput = document.getElementById('search-input');
const statusBar = document.getElementById('status');

let allGames = [];
let filter = '';

async function refresh() {
  if (statusBar) statusBar.textContent = 'Chargement du catalogue...';
  try {
    // On utilise l'API exposée par le preload
    allGames = await window.api.getGames();
    if (statusBar) statusBar.textContent = `${allGames.length} jeux dans le catalogue`;
    render();
  } catch (err) {
    if (statusBar) statusBar.textContent = `Erreur: ${err.message}`;
  }
}

function render() {
  if (!grid) return;
  grid.innerHTML = '';
  
  const filtered = allGames.filter((g) =>
    g.title.toLowerCase().includes(filter.toLowerCase())
  );

  filtered.forEach((game) => {
    const card = document.createElement('div');
    card.className = 'game-card';
    card.dataset.state = game.state || 'idle';

    const cover = document.createElement('div');
    cover.className = 'game-cover';
    if (game.cover) {
      cover.style.backgroundImage = `url("${game.cover}")`;
    } else {
      cover.textContent = game.title.slice(0, 1).toUpperCase();
    }

    const info = document.createElement('div');
    info.className = 'game-info';

    const title = document.createElement('h3');
    title.className = 'game-title';
    title.textContent = game.title;

    const source = document.createElement('span');
    source.className = 'game-source';
    source.textContent = game.source || '—';

    const btn = document.createElement('button');
    btn.className = 'game-btn';

    if (game.state === 'installed') {
      btn.textContent = 'Play';
      btn.classList.add('btn-play');
    } else if (game.state === 'downloaded') {
      btn.textContent = 'Install';
      btn.classList.add('btn-install');
    } else {
      btn.textContent = 'Télécharger';
      btn.classList.add('btn-download');
    }

    btn.addEventListener('click', () => onAction(game, btn));

    info.appendChild(title);
    info.appendChild(source);
    info.appendChild(btn);
    card.appendChild(cover);
    card.appendChild(info);
    grid.appendChild(card);
  });
}

async function onAction(game, btn) {
  btn.disabled = true;
  const prev = btn.textContent;

  try {
    if (game.state === 'installed') {
      btn.textContent = 'Lancement...';
      const res = await window.api.launchGame(game);
      if (res.status !== 'launched') {
        if (statusBar) statusBar.textContent = `Erreur: ${res.message}`;
        btn.textContent = prev;
        btn.disabled = false;
      } else {
        btn.textContent = 'Play';
        btn.disabled = false;
      }
      return;
    }

    if (game.state === 'downloaded') {
      btn.textContent = 'Installation...';
      const res = await window.api.launchGame(game);
      if (res.status === 'launched') {
        game.state = 'installed';
        render();
      } else {
        if (statusBar) statusBar.textContent = `Erreur: ${res.message}`;
        btn.textContent = prev;
        btn.disabled = false;
      }
      return;
    }

    // idle → télécharger
    btn.textContent = 'Téléchargement...';
    const res = await window.api.installGame(game);
    if (res.status === 'downloaded' || res.status === 'already-downloaded') {
      game.state = 'downloaded';
      render();
    } else {
      if (statusBar) statusBar.textContent = `Erreur: ${res.message || res.status}`;
      btn.textContent = prev;
      btn.disabled = false;
    }
  } catch (err) {
    if (statusBar) statusBar.textContent = `Erreur: ${err.message}`;
    btn.textContent = prev;
    btn.disabled = false;
  }
}

if (searchInput) {
  searchInput.addEventListener('input', (e) => {
    filter = e.target.value;
    render();
  });
}

// Écoute de la progression du téléchargement depuis le main process
if (window.api && window.api.onDownloadProgress) {
  window.api.onDownloadProgress((chunk) => {
    if (statusBar) statusBar.textContent = chunk.trim().slice(-200);
  });
}

refresh();
