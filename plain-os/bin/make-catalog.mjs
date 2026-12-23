#!/usr/bin/env node
/**
 * Convertit une liste de jeux simple en manifeste Plain OS.
 *
 * Usage :
 *   node plain-os/bin/make-catalog.mjs "Nom du catalogue" liste.json > manifest.json
 *
 * `liste.json` est un tableau :
 *   [{ "id": "…", "title": "…", "kind": "appimage", "url": "…", "sha256": "…",
 *      "cover": "…", "description": "…", "source": "…" }]
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { toPlainManifest } = require('../lib/ninogames.js');

const [name, file] = process.argv.slice(2);
if (!name || !file) {
  console.error('Usage : make-catalog.mjs "Nom du catalogue" liste.json');
  process.exit(1);
}

let games;
try {
  games = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (err) {
  console.error(`Lecture impossible : ${err.message}`);
  process.exit(1);
}
if (!Array.isArray(games)) {
  console.error('Le fichier doit contenir un tableau JSON.');
  process.exit(1);
}

process.stdout.write(`${JSON.stringify(toPlainManifest(name, games), null, 2)}\n`);
