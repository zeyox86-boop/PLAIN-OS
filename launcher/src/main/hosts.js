const fsp = require('fs');

async function jget(url, headers) {
  const r = await fetch(url, { headers: Object.assign({ 'User-Agent': 'Mozilla/5.0' }, headers || {}) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

async function pixeldrain(url) {
  const m = url.match(/pixeldrain\.com\/(?:u|api\/file)\/([A-Za-z0-9]+)/);
  if (!m) throw new Error('ID pixeldrain introuvable');
  const id = m[1];
  let info = {};
  try { info = await jget('https://pixeldrain.com/api/file/' + id + '/info'); } catch (e) {}
  return {
    url: 'https://pixeldrain.com/api/file/' + id + '?download=1',
    name: (info && info.name) ? info.name : (id + '.bin'),
    size: (info && info.size) || 0,
  };
}

async function gofile(url) {
  const m = url.match(/gofile\.io\/d\/([A-Za-z0-9]+)/);
  if (!m) throw new Error('lien gofile invalide');
  const id = m[1];
  const r = await fetch('https://api.gofile.io/contents/' + id + '?wt=4fd6sg89d7s6', {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  const j = await r.json();
  if (!j || j.status !== 'ok' || !j.data) throw new Error('gofile: ' + (j && j.status));
  const children = j.data.children || {};
  const files = Object.values(children).filter((c) => c.type === 'file');
  if (!files.length) throw new Error('gofile: aucun fichier');
  files.sort((a, b) => (b.size || 0) - (a.size || 0));
  const f = files[0];
  return { url: f.link, name: f.name || 'file', size: f.size || 0 };
}

async function dropbox(url) {
  const u = new URL(url);
  u.searchParams.set('dl', '1');
  return { url: u.toString(), name: decodeURIComponent((u.pathname.split('/').pop() || 'file')) };
}

async function resolve(download) {
  const url = (download && download.url) || '';
  const host = ((download && download.host) || '').toLowerCase();
  if (!url) throw new Error('URL manquante');
  if (host === 'pixeldrain' || /pixeldrain\./i.test(url)) return pixeldrain(url);
  if (host === 'gofile' || /gofile\.io/i.test(url)) return gofile(url);
  if (host === 'dropbox' || /dropbox\./i.test(url)) return dropbox(url);
  if (/\.(rar|zip|7z)(\?|$)/i.test(url)) return { url, name: '' };
  throw new Error('Hebergeur non pris en charge : ' + (host || 'inconnu'));
}

module.exports = { resolve, pixeldrain, gofile, dropbox };
