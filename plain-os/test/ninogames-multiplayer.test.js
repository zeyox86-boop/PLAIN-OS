'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const multiplayer = require('../lib/ninogames-multiplayer');

function createWindowsFs(files) {
  const knownFiles = new Set(files.map((file) => path.win32.normalize(file).toLowerCase()));
  const directories = new Set();
  for (const file of knownFiles) {
    let parent = path.win32.dirname(file);
    while (parent && parent !== path.win32.dirname(parent)) {
      directories.add(parent.toLowerCase());
      parent = path.win32.dirname(parent);
    }
  }
  const stats = (file) => {
    const normalized = path.win32.normalize(file).toLowerCase();
    if (knownFiles.has(normalized)) return { isFile: () => true, isDirectory: () => false };
    if (directories.has(normalized)) return { isFile: () => false, isDirectory: () => true };
    const error = new Error(`ENOENT: ${file}`);
    error.code = 'ENOENT';
    throw error;
  };
  const readdirSync = (dir) => {
    const root = path.win32.normalize(dir).toLowerCase();
    const entries = new Map();
    for (const target of [...knownFiles, ...directories]) {
      if (!target.startsWith(`${root}\\`)) continue;
      const rest = target.slice(root.length + 1);
      const childName = rest.split('\\')[0];
      if (!childName) continue;
      const full = path.win32.join(dir, childName);
      const isDir = rest.includes('\\') || directories.has(path.win32.normalize(full).toLowerCase());
      entries.set(childName.toLowerCase(), {
        name: childName,
        isFile: () => !isDir,
        isDirectory: () => isDir,
      });
    }
    return [...entries.values()];
  };
  return { statSync: stats, readdirSync };
}

const roots = {
  mw2: 'C:\\Games\\MW2',
  mwr: 'C:\\Games\\MWR',
  cod4: 'C:\\Games\\COD4',
  cod2: 'C:\\Games\\COD2',
  gtav: 'C:\\Games\\GTAV',
  gtaiv: 'C:\\Games\\GTAIV',
};
const externalClient = 'C:\\Users\\Player\\AppData\\Local\\Jack\'s Mini Network\\Grand Theft Auto Connected\\Launcher.exe';
const gtacServer = 'C:\\Users\\Player\\AppData\\Roaming\\NinoGames\\gtac-server\\Multi Theft Auto Server.exe';

const fixtureFiles = [
  `${roots.mw2}\\iw4mp.exe`, `${roots.mw2}\\iw4x.exe`,
  `${roots.mwr}\\h1_mp64_ship.exe`, `${roots.mwr}\\h1-mod.exe`,
  `${roots.cod4}\\iw3mp.exe`, `${roots.cod4}\\bin\\cod4x_021\\cod4x_021.dll`,
  `${roots.cod2}\\CoD2MP_s.exe`, `${roots.cod2}\\mss32_original.dll`,
  `${roots.gtav}\\GTA5.exe`, `${roots.gtav}\\RageCoop.Client.dll`,
  `${roots.gtav}\\RageCoop.Server\\RageCoop.Server.exe`,
  `${roots.gtaiv}\\GTAIV.exe`, externalClient, gtacServer,
];
const games = [
  { title: 'Call of Duty: Modern Warfare 2', externalId: 'mw2', path: `${roots.mw2}\\iw4mp.exe`, installDir: roots.mw2 },
  { title: 'Call of Duty: Modern Warfare Remastered', externalId: 'mwr', path: `${roots.mwr}\\h1_mp64_ship.exe`, installDir: roots.mwr },
  { title: 'Call of Duty 4: Modern Warfare', externalId: 'cod4', path: `${roots.cod4}\\iw3mp.exe`, installDir: roots.cod4 },
  { title: 'Call of Duty 2', externalId: 'cod2', path: `${roots.cod2}\\CoD2MP_s.exe`, installDir: roots.cod2 },
  { title: 'Grand Theft Auto V', externalId: 'gtav', path: `${roots.gtav}\\GTA5.exe`, installDir: roots.gtav },
  { title: 'Grand Theft Auto IV', externalId: 'gtaiv', path: `${roots.gtaiv}\\GTAIV.exe`, installDir: roots.gtaiv },
];
const env = {
  APPDATA: 'C:\\Users\\Player\\AppData\\Roaming',
  LOCALAPPDATA: 'C:\\Users\\Player\\AppData\\Local',
  USERPROFILE: 'C:\\Users\\Player',
};

function detect(files = fixtureFiles, installedGames = games) {
  return multiplayer.detectInstalledMods(installedGames, {
    platform: 'win32',
    path: path.win32,
    fs: createWindowsFs(files),
    env,
    appDataPath: env.APPDATA,
  });
}

test('le manifeste multijoueur contient les six jeux mais aucun flux d’installation', () => {
  assert.deepEqual(multiplayer.MOD_DEFINITIONS.map((mod) => mod.id), [
    'iw4x', 'h1-mod', 'cod4x', 'cod2x', 'ragecoop', 'gtac',
  ]);
  for (const mod of multiplayer.MOD_DEFINITIONS) {
    assert.ok(mod.party.port > 0, `${mod.id} a un port`);
    assert.ok(mod.party.joinArgs || mod.party.connectTpl || mod.party.presetFile, `${mod.id} a un flux de connexion`);
    assert.equal('manifestUrl' in mod, false);
    assert.equal('installSteps' in mod, false);
    assert.equal('serverUrl' in mod, false);
  }
});

test('la détection exige un jeu de base et les marqueurs du mod déjà présent', () => {
  const result = detect();
  assert.equal(result.supported, true);
  assert.equal(result.mods.length, 6);
  assert.ok(result.mods.every((mod) => mod.installed), JSON.stringify(result.mods.map((mod) => [mod.id, mod.missingReason])));
  assert.ok(result.mods.every((mod) => mod.hostAvailable));
  assert.equal(result.mods.find((mod) => mod.id === 'cod4x').exePath, `${roots.cod4}\\iw3mp.exe`);
  assert.equal(result.mods.find((mod) => mod.id === 'ragecoop').exePath, `${roots.gtav}\\GTA5.exe`);
  assert.equal(result.mods.find((mod) => mod.id === 'gtac').exePath, externalClient);
  assert.equal(result.mods.find((mod) => mod.id === 'gtac').serverExePath, gtacServer);

  const missing = detect([`${roots.mw2}\\iw4mp.exe`], [games[0]]);
  const iw4x = missing.mods.find((mod) => mod.id === 'iw4x');
  assert.equal(iw4x.installed, false);
  assert.match(iw4x.missingReason, /iw4x\.exe/i);
  assert.equal(missing.mods.find((mod) => mod.id === 'gtac').installed, false);
});

test('la bibliothèque NinoGames et les mods Windows sont signalés comme non pris en charge sous Linux', () => {
  const result = multiplayer.detectInstalledMods(games, { platform: 'linux' });
  assert.equal(result.supported, false);
  assert.match(result.message, /Wine\/Proton/);
  assert.ok(result.mods.every((mod) => !mod.installed && !mod.launchAvailable));
});

test('les paramètres hôte valident la carte et produisent des arguments pour les quatre CoD', () => {
  const detected = detect().mods;
  const iw4x = multiplayer.buildHostPlan(detected.find((mod) => mod.id === 'iw4x'), {
    map: 'mp_rust', timelimit: 25, scorelimit: 0,
  });
  assert.deepEqual(iw4x.args, [
    '-nointro', '+set', 'scr_war_timelimit', '25', '+set', 'scr_war_scorelimit', '0', '+devmap', 'mp_rust',
  ]);
  assert.equal(iw4x.port, 28960);

  const h1 = multiplayer.buildHostPlan(detected.find((mod) => mod.id === 'h1-mod'), { map: 'mp_crash' });
  assert.deepEqual(h1.args, ['-multiplayer', '+set', 'net_port', '3074', '+devmap', 'mp_crash']);
  const cod4 = multiplayer.buildHostPlan(detected.find((mod) => mod.id === 'cod4x'), { map: 'mp_crash' });
  assert.ok(cod4.args.includes('sv_authorizemode'));
  const cod2 = multiplayer.buildHostPlan(detected.find((mod) => mod.id === 'cod2x'), { map: 'mp_carentan' });
  assert.ok(cod2.args.includes('sv_cracked'));
  assert.throws(() => multiplayer.buildHostPlan(detected.find((mod) => mod.id === 'iw4x'), { map: 'not-a-map' }), /Carte invalide/);
});

test('les clients GTA V et GTA IV utilisent le preset RageCoop ou l’URI GTA Connected', () => {
  const detected = detect().mods;
  const ragecoop = multiplayer.buildJoinPlan(detected.find((mod) => mod.id === 'ragecoop'));
  assert.equal(ragecoop.type, 'preset');
  assert.equal(ragecoop.presetValue, '10.244.244.1:4499');
  assert.equal(ragecoop.presetPath, `${roots.gtav}\\Scripts\\RageCoop\\Data\\RageCoop.Client.Settings.xml`);

  const gtac = multiplayer.buildJoinPlan(detected.find((mod) => mod.id === 'gtac'));
  assert.equal(gtac.type, 'uri');
  assert.deepEqual(gtac.args, ['gtac://connect/10.244.244.1:22000/gta:iv']);
});

test('les hôtes GTA exigent les serveurs déjà installés et n’inventent pas de téléchargement', () => {
  const result = detect(fixtureFiles.filter((file) => file !== `${roots.gtav}\\RageCoop.Server\\RageCoop.Server.exe` && file !== gtacServer));
  const ragecoop = result.mods.find((mod) => mod.id === 'ragecoop');
  const gtac = result.mods.find((mod) => mod.id === 'gtac');
  assert.equal(ragecoop.installed, true);
  assert.equal(ragecoop.hostAvailable, false);
  assert.match(ragecoop.hostMissingReason, /Aucun serveur ne sera téléchargé/);
  assert.equal(gtac.hostAvailable, false);
  assert.throws(() => multiplayer.buildHostPlan(ragecoop), /Serveur RageCoop/);
  assert.throws(() => multiplayer.buildHostPlan(gtac), /Serveur GTA Connected/);
});

test('la configuration XML est mise à jour sans effacer les autres valeurs et échappe les données', () => {
  const original = '<?xml version="1.0"?><Settings><Port>1</Port><Keep>true</Keep></Settings>\n';
  const updated = multiplayer.upsertXmlField(original, 'Port', 4499, 'Settings');
  assert.match(updated, /<Port>4499<\/Port>/);
  assert.match(updated, /<Keep>true<\/Keep>/);
  const inserted = multiplayer.upsertXmlField('<Settings><ServerKey /></Settings>', 'ServerKey', '<&');
  assert.match(inserted, /<ServerKey>&lt;&amp;<\/ServerKey>/);
  assert.throws(() => multiplayer.upsertXmlField('<Settings/>', 'bad><field', 'x'), /XML invalide/);

  const rage = multiplayer.buildRageCoopServerSettings({ id: 'ragecoop' }, {
    MaxPlayers: 100, NpcStreamingDistance: 75, UseVoice: false, unrelated: 'ignored',
  });
  assert.equal(rage.MaxPlayers, '50');
  assert.equal(rage.NpcStreamingDistance, '75');
  assert.equal(rage.UseVoice, false);
  assert.equal('unrelated' in rage, false);
  const gtacXml = multiplayer.renderGtacServerXml({ id: 'gtac' }, { maxplayers: 100 });
  assert.match(gtacXml, /<maxplayers>32<\/maxplayers>/);
  assert.match(gtacXml, /<port>22000<\/port>/);
  assert.doesNotMatch(gtacXml, /\{(?:maxplayers|port)\}/);
});
