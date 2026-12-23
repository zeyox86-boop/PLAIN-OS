'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const rendererDir = path.join(__dirname, '..', 'renderer');
const html = fs.readFileSync(path.join(rendererDir, 'index.html'), 'utf8');
const renderer = fs.readFileSync(path.join(rendererDir, 'renderer.js'), 'utf8');
const styles = fs.readFileSync(path.join(rendererDir, 'styles.css'), 'utf8');
const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

test('Plain OS affiche directement le Catalogue sans écran de démarrage', () => {
  assert.doesNotMatch(`${html}\n${renderer}\n${styles}\n${main}`, /splash/i);

  assert.match(html, /<section class="view active" id="view-catalog" data-view="catalog">/);
  assert.match(html, /<section class="view" id="view-library" data-view="library" hidden>/);
  assert.match(html, /id="startup-status"[^>]*aria-live="polite"[^>]*hidden/);
  assert.match(renderer, /function setStartupStatus\(message\)/);
  assert.match(renderer, /view:\s*'catalog'/);
  assert.match(renderer, /if \(!state\.settingsReady \|\| state\.catalogTried\) return;/);
  assert.match(renderer, /function initializeShell\(\)[\s\S]*?renderCatalogHome\(\);\s*renderCatalog\(\);\s*setCatalogStatus\('Préparation du catalogue…'\);/);
  assert.ok(
    renderer.indexOf('initializeShell();') < renderer.indexOf('(async function init()'),
    'la structure du catalogue doit être activée avant l’initialisation asynchrone'
  );
});

test('le Catalogue distingue les fiches SteamRIP/AnkerGames des fichiers téléchargeables', () => {
  assert.match(html, /SteamRIP et AnkerGames/);
  assert.match(html, /id="catalog-search"/);
  assert.match(html, /id="catalog-source-filter"/);
  assert.match(main, /catalog:sourceLists/);
  assert.match(main, /createElectronNetFetch\(net\)/);
  assert.match(main, /fetch: fetchGameSourcePage/);
  assert.match(renderer, /entry\.kind === 'external'/);
  assert.match(renderer, /Ouvrir la fiche web/);
  assert.match(renderer, /ne télécharge ni n’installe les jeux depuis ces fiches/);
});

test('la navigation Accueil, Parcourir et Bibliothèque est câblée', () => {
  assert.match(renderer, /\{ id: 'catalog', label: 'Accueil'/);
  assert.match(renderer, /\{ id: 'browse', label: 'Parcourir'/);
  assert.match(html, /data-action="open-browse"/);
  assert.match(html, /data-action="open-library"/);
  assert.match(renderer, /case 'open-browse':\s*showView\('browse'\)/);
  assert.match(renderer, /case 'open-library':\s*showView\('library'\)/);
  assert.match(renderer, /search\.addEventListener\('input',[\s\S]*?showView\('browse'\)/);
});

test('la page Multijoueur est reliée au pont IPC et ne propose que des mods locaux détectés', () => {
  const preload = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  const multiplayer = fs.readFileSync(path.join(__dirname, '..', 'lib', 'ninogames-multiplayer.js'), 'utf8');
  assert.match(html, /id="view-multiplayer" data-view="multiplayer"/);
  assert.match(html, /id="multiplayer-mod-list"/);
  assert.match(html, /id="party-join-code"/);
  assert.match(renderer, /\{ id: 'multiplayer', label: 'Multijoueur'/);
  assert.match(renderer, /plain\.getMultiplayerMods\(\)/);
  assert.match(renderer, /plain\.hostParty\(\)/);
  assert.match(renderer, /plain\.joinParty\(code\)/);
  assert.match(preload, /getMultiplayerMods:.*multiplayer:mods/);
  assert.match(main, /ipcMain\.handle\('multiplayer:game:host'/);
  assert.match(main, /ipcMain\.handle\('multiplayer:game:join'/);
  assert.match(multiplayer, /detectInstalledMods/);
  assert.match(multiplayer, /mod\.requiredFiles/);
  assert.match(multiplayer, /Les exécutables multijoueur NinoGames sont des applications Windows/);
});

test('les jeux NinoGames installés sont jouables depuis l’accueil sans modifier leurs fichiers', () => {
  assert.match(html, /id="home-nino-installed" hidden/);
  assert.match(html, /id="home-nino-setup" hidden/);
  assert.match(html, /id="home-nino-installed-message"/);
  assert.match(html, /NinoGamesData/);
  assert.match(html, /fichiers resteront inchangés/i);
  assert.match(html, /data-action="pick-ninogames-library"/);
  assert.match(renderer, /state\.games\.filter\(\(game\) => game\.ninogames\)/);
  assert.match(renderer, /source\.stale \|\| source\.partial/);
  assert.match(renderer, /const useNinoFallback = installedNino\.length > 0 && \([\s\S]*?state\.catalogLoading && sourceGames\.length === 0/);
  assert.match(renderer, /const showNinoSetup = state\.platform === 'win32'/);
  assert.match(renderer, /if \(state\.featuredGame\.ninogames\) launchGame\(state\.featuredGame\.id\)/);
  assert.match(renderer, /renderStoreRow\('home-nino-row', installedNino, \(game\) => launchGame\(game\.id\)\)/);
  assert.match(renderer, /const useInstalledFeature = installedNino\.length > 0 &&/);
  assert.match(renderer, /state\.featuredGameChosen = true/);
  assert.match(renderer, /const res = game\.ninogames\s*\? await plain\.launchNinoGamesGame\(game\.externalId\)/);
  assert.match(renderer, /NinoGames · Cliquer pour jouer/);
  assert.match(renderer, /class: 'store-card-action', text: 'Jouer'/);
  assert.match(renderer, /Jouer à \$\{game\.title\}/);
  assert.match(renderer, /class: 'sidebar-game sidebar-game-configure'/);
});
