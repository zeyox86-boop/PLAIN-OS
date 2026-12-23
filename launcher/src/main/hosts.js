// language: JavaScript, file: launcher/src/main/hosts.js
// Résolveurs par host : URL catalogue → URL directe de fichier + filename.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

async function fetchText(url, opts = {}) {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', ...(opts.headers || {}) },
    ...opts,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return await res.text();
}

async function resolve(url) {
  const host = new URL(url).hostname.toLowerCase();
  if (host.includes('pixeldrain')) return resolvePixeldrain(url);
  if (host.includes('gofile')) return resolveGofile(url);
  if (host.includes('dropbox')) return resolveDropbox(url);
  if (host.includes('mediafire')) return resolveMediafire(url);
  if (host.includes('krakenfiles')) return resolveKraken(url);
  if (host.includes('workupload')) return resolveWorkupload(url);
  if (host.includes('mega.nz')) throw new Error('mega : télécharge via un autre host');
  if (host.includes('1fichier')) throw new Error('1fichier : captcha, télécharge manuellement');
  if (host.includes('rapidgator')) throw new Error('rapidgator : compte premium requis');
  return resolveGeneric(url);
}

async function resolvePixeldrain(url) {
  const id = new URL(url).pathname.match(/\/(?:u|file)\/([^/?#]+)/)?.[1];
  if (!id) throw new Error('pixeldrain : ID absent');
  const direct = `https://pixeldrain.com/api/file/${id}?download=1`;
  let filename = null, size = null;
  try {
    const info = await fetch(`https://pixeldrain.com/api/file/${id}/info`, { headers: { 'User-Agent': UA } });
    if (info.ok) { const j = await info.json(); filename = j.name; size = j.size; }
  } catch {}
  return { files: [{ url: direct, filename: filename || `${id}.bin`, size }] };
}

async function resolveGofile(url) {
  const id = new URL(url).pathname.match(/\/(?:d|f)\/([^/?#]+)/)?.[1];
  if (!id) throw new Error('gofile : ID absent');
  const acc = await (await fetch('https://api.gofile.io/accounts', { method: 'POST', headers: { 'User-Agent': UA } })).json();
  const token = acc?.data?.token;
  if (!token) throw new Error('gofile : token KR');
  const c = await (await fetch(`https://api.gofile.io/contents/${id}?wt=4fd6sg89d7s6`, {
    headers: { 'User-Agent': UA, Authorization: `Bearer ${token}` },
  })).json();
  if (c.status !== 'ok') throw new Error('gofile : ' + (c.status || '?'));
  const children = Object.values(c?.data?.children || {});
  if (!children.length) throw new Error('gofile : dossier vide');
  return { files: children.map(ch => ({ url: ch.link, filename: ch.name, size: ch.size })) };
}

async function resolveDropbox(url) {
  const u = new URL(url);
  u.searchParams.set('dl', '1');
  let filename = null, size = null;
  try {
    const head = await fetch(u.toString(), { method: 'HEAD', redirect: 'follow', headers: { 'User-Agent': UA } });
    const cd = head.headers.get('content-disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    if (m) filename = decodeURIComponent(m[1]);
    size = Number(head.headers.get('content-length')) || null;
  } catch {}
  return { files: [{ url: u.toString(), filename: filename || 'file.bin', size }] };
}

async function resolveMediafire(url) {
  const html = await fetchText(url);
  const m = html.match(/href="(https:\/\/download[0-9]+\.mediafire\.com\/[^"]+)"/i)
         || html.match(/href="(https:\/\/[a-z0-9.-]+\.mediafire\.com\/[^"]*\.(?:rar|zip|7z|r\d{2})[^"]*)"/i);
  if (!m) throw new Error('mediafire : lien direct introuvable');
  const href = m[1].replace(/&amp;/g, '&');
  let filename = null;
  try { filename = decodeURIComponent(new URL(href).pathname.split('/').pop()); } catch {}
  return { files: [{ url: href, filename: filename || 'file.bin', size: null }] };
}

async function resolveKraken(url) {
  const html = await fetchText(url);
  const m = html.match(/href="([^"]+\/download\/[^"]+)"/);
  if (!m) throw new Error('krakenfiles : lien introuvable');
  return { files: [{ url: new URL(m[1], url).toString(), filename: null, size: null }] };
}

async function resolveWorkupload(url) {
  const html = await fetchText(url);
  const m = html.match(/href="([^"]+\/download\/[^"]+)"/);
  if (!m) throw new Error('workupload : lien introuvable');
  return { files: [{ url: new URL(m[1], url).toString(), filename: null, size: null }] };
}

async function resolveGeneric(url) {
  const html = await fetchText(url);
  const pats = [
    /href="(https?:\/\/[^"]+\.(?:rar|zip|7z|r\d{2}|z\d{2}|001))"/i,
    /(https?:\/\/[^"'\s]+\.(?:rar|zip|7z))/i,
  ];
  for (const p of pats) {
    const m = html.match(p);
    if (m) return { files: [{ url: m[1].replace(/&amp;/g, '&'), filename: null, size: null }] };
  }
  throw new Error('résolveur auto KO — utilise "Ouvrir dans le navigateur"');
}

module.exports = { resolve };
