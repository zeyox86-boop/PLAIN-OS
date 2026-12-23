'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const library = require('../lib/ninogames-library');
const launcher = require('../lib/launcher');

const executable = 'C:\\Users\\Nino\\Games\\space\\space.exe';
const installDir = 'C:\\Users\\Nino\\Games\\space';
const filePath = 'C:\\Users\\Nino\\AppData\\Roaming\\NinoGames\\sudata.json';

function fakeFs(contents) {
  return {
    readFileSync(target) {
      if (target === filePath) return JSON.stringify(contents);
      const error = new Error('not found');
      error.code = 'ENOENT';
      throw error;
    },
    statSync(target) {
      if (target === executable) return { isFile: () => true };
      throw new Error('not a file');
    },
  };
}

const options = (fs) => ({ platform: 'win32', path: path.win32, fs });

test('defaultLibraryPath vise le fichier de données NinoGames sous AppData', () => {
  assert.equal(
    library.defaultLibraryPath('C:\\Users\\Nino\\AppData\\Roaming'),
    filePath
  );
});

test('normalizeLibrary importe uniquement les jeux installés avec un exe dans leur dossier', () => {
  const games = library.normalizeLibrary({
    'space-game': {
      title: 'Space Game',
      status: 'installed',
      installDir,
      execPath: executable,
      launchArgs: '--windowed -language fr',
      coverImage: 'https://example.org/space.jpg',
    },
    downloading: {
      title: 'En cours', status: 'downloading', installDir, execPath: executable,
    },
    outside: {
      title: 'Hors dossier', status: 'installed', installDir, execPath: 'C:\\Windows\\system32\\cmd.exe',
    },
    missing: {
      title: 'Introuvable', status: 'installed', installDir, execPath: 'C:\\Games\\missing.exe',
    },
  }, options({ statSync: fakeFs({}).statSync }));

  assert.equal(games.length, 1);
  assert.deepEqual(games[0], {
    id: 'ninogames:space-game',
    externalId: 'space-game',
    title: 'Space Game',
    kind: 'windows',
    path: executable,
    installDir,
    args: ['--windowed', '-language', 'fr'],
    cover: 'https://example.org/space.jpg',
    description: '',
    source: 'NinoGames',
    ninogames: true,
  });

  const command = launcher.resolveCommand(games[0], { platform: 'win32' });
  assert.equal(command.cmd, executable);
  assert.deepEqual(command.args, ['--windowed', '-language', 'fr']);
  assert.equal(command.windows, true);
});

test('readLibraryFile fournit les jeux installés et un message si le fichier manque', () => {
  const contents = {
    library: {
      'space-game': { title: 'Space Game', status: 'installed', installDir, execPath: executable },
    },
  };
  const result = library.readLibraryFile(filePath, options(fakeFs(contents)));
  assert.equal(result.supported, true);
  assert.equal(result.found, true);
  assert.equal(result.games.length, 1);
  assert.equal(result.message, '');

  const missing = library.readLibraryFile('C:\\missing\\sudata.json', options(fakeFs(contents)));
  assert.equal(missing.found, false);
  assert.match(missing.message, /introuvable/i);
});

test('readLibraryFile refuse les plateformes non Windows et les fichiers mal formés', () => {
  const unsupported = library.readLibraryFile(filePath, { platform: 'linux' });
  assert.equal(unsupported.supported, false);
  assert.equal(unsupported.games.length, 0);

  const malformed = library.readLibraryFile(filePath, options({
    readFileSync: () => '{invalid',
  }));
  assert.equal(malformed.found, true);
  assert.match(malformed.message, /Impossible de lire/i);
});
