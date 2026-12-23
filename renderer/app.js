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
      [
        g.title,
        g.source,
        ...(g.details?.genres || []),
      ].join(' '),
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

  detail.appendChild(el('h2', null, g.title || g.slug));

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
      .map(([k, v]) => `${k}: ${v}`)
      .join('\n');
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

  detail.appendChild(el('div', 'k', 'Downloads'));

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
  } catch (_) {
    // ignore
  }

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

boot();
