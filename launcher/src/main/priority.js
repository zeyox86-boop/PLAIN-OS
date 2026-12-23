'use strict';
/**
 * PLAIN CONSOLE - systeme de priorite d'installation.
 *
 * Regles (score le plus haut = installe en premier) :
 *   10000  jeu "pin"     -> l'utilisateur veut jouer a CELUI-LA maintenant
 *    5000  favori        -> priority:'high' ou options.starred
 *    1000  GTA           -> GTA / Grand Theft Auto passe avant tout le reste
 *    -500  deja installe -> moins urgent
 * A score egal : ordre d'arrivee (enqueuedAt croissant).
 */

const GTA_RE = /\b(gta|grand\s*theft\s*auto)\b/i;

function isGta(game) {
  if (!game) return false;
  const blob = String(game.title || '') + ' ' + String(game.slug || '');
  return GTA_RE.test(blob.replace(/[-_]+/g, ' '));
}

let pinnedSlug = null;

function pin(slug) {
  pinnedSlug = slug ? String(slug) : null;
  return pinnedSlug;
}

function getPinned() {
  return pinnedSlug;
}

function score(job) {
  const g = (job && job.game) ? job.game : (job || {});
  const opts = (job && job.opts) || {};
  let s = 0;
  if (opts.pin === true || (pinnedSlug && g.slug === pinnedSlug)) s += 10000;
  if (g.priority === 'high' || opts.starred) s += 5000;
  if (isGta(g)) s += 1000;
  if (g.installed) s -= 500;
  return s;
}

function order(jobs) {
  return [...(jobs || [])].sort((a, b) => {
    const d = score(b) - score(a);
    if (d !== 0) return d;
    return (a.enqueuedAt || 0) - (b.enqueuedAt || 0);
  });
}

function pickNext(jobs) {
  const o = order(jobs);
  return o.length ? o[0] : null;
}

module.exports = { isGta, score, order, pickNext, pin, getPinned };