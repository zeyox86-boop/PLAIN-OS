# plain-os — application Electron

Interface Plain OS noir et blanc, packagée pour Debian live et en application
Windows x64. La navigation à la manette reste expérimentale.

## Développement

```bash
npm ci
npm start
npm test
```

Avec `npm start`, l’application surveille les sources en mode développement : une
modification de l’interface (HTML, CSS, JavaScript du rendu ou ressources)
recharge la fenêtre après une courte pause; une modification de `main.js` ou des
modules `lib/` redémarre Electron, sauf `lib/gamepad.js` qui recharge l’interface.
Ce mécanisme est désactivé dans les builds packagés. Il ne publie ni ne pousse les changements.

## Produire les `.exe` Windows

Sur Windows x64 avec Node.js 22 :

```powershell
npm ci
npm test
npm run dist:win
```

Les deux exécutables apparaissent dans `release/` : installateur NSIS et
version portable. La CI réalise le même build sur un runner Windows et dépose
les `.exe` comme artefact de workflow. Voir [../docs/WINDOWS.md](../docs/WINDOWS.md).

## Tests

La suite `node:test` couvre le stockage, les lanceurs, les sources de jeux, le
catalogue, les transferts, les mises à jour, les manettes et l’intégration
NinoGames (détection locale, préparation des arguments de party et réseau
EasyTier simulé). Ces tests unitaires ne remplacent pas une partie réelle sur
un PC Windows ni un essai de l’ISO Debian.

## Modules

| Fichier | Rôle |
|---|---|
| `main.js` | Fenêtre kiosque, IPC, actions système |
| `preload.js` | Pont `window.plain` (contextIsolation actif) |
| `lib/store.js` | Bibliothèque + réglages, écriture atomique |
| `lib/launcher.js` | Lancement Linux/AppImage et `.exe` Windows sur sa plateforme |
| `lib/catalog.js` | Manifeste local/distant, téléchargement vérifié, liens vers fiches externes |
| `lib/game-sources.js` | Listes SteamRIP/AnkerGames, cache six heures, aucune résolution de fichier |
| `lib/updater.js` | Vérification de version et téléchargement d'archive |
| `lib/transfer.js` | Téléchargements en flux, empreinte SHA-256 et progression |
| `lib/ninogames.js` | Suivi de la version du lanceur NinoGames |
| `lib/ninogames-library.js` | Lecture en lecture seule des jeux installés dans NinoGames sous Windows |
| `lib/ninogames-multiplayer.js` | Détection locale d’IW4x, H1-Mod, CoD4x, CoD2x, RageCoop et GTA Connected; préparation des lancements hôte/client |
| `lib/ninogames-party.js` | Réseau privé EasyTier, téléchargement à la demande du seul outil réseau et gestion de session |
| `lib/multiplayermod.json` | Ports, cartes, arguments de lancement et champs serveur (sans liens d’installation de jeux/mods) |
| `lib/gamepad.js` | Mapping manette (logique pure et tests unitaires) |
| `lib/dev-watcher.js` | Rechargement à chaud du rendu en mode développement |
| `renderer/` | Interface HTML/CSS/JS et marque utilisateur |

## Sécurité et limites

- Le rendu n'a pas accès à Node (`contextIsolation`, pas de `nodeIntegration`).
- Les URL ouvertes extérieurement sont limitées à `http(s)`.
- Les téléchargements de catalogue sont vérifiés par SHA-256 quand il est fourni.
- Les `.exe` ne sont lancés que par le build Windows ; l'ISO Debian ne lance pas
  les applications Windows (Wine/Proton absents).
- Le catalogue demande les listes SteamRIP et AnkerGames, conserve un cache
  de six heures et ouvre uniquement les fiches web de ces sources. Il ne résout
  pas leurs liens de fichiers et ne télécharge pas les jeux listés.
- Sous Windows, l’intégration NinoGames lit la bibliothèque locale et lance
  uniquement des `.exe` déjà installés. Le multijoueur recherche aussi les
  marqueurs des six mods pris en charge; il ne télécharge ni jeux, ni mods, ni
  serveurs de jeu. GTA V/IV ne peuvent héberger que si leur serveur dédié existe
  déjà dans le dossier attendu.
- EasyTier est le seul binaire optionnel téléchargé, après action de l’utilisateur,
  depuis une release GitHub officielle vers les données de Plain OS. Il démarre
  sans élévation ni `taskkill` global; si Windows exige des droits pour créer
  son adaptateur, Plain OS signale l’échec et ne déclenche pas d’invite UAC. Le
  relais configuré par NinoGames est `225284.xyz:11010` (tiers).
- L’ISO Debian ne lance pas ces `.exe` et aucune prise en charge Wine/Proton n’est
  établie. Les tests simulent EasyTier et les chemins Windows; aucune partie
  réelle n’a encore été validée sur un PC Windows.
- Le build Windows est non signé et peut déclencher SmartScreen.
- Aucun build Windows ou test end-to-end n'a été réalisé dans le sandbox ; la
  CI Windows doit confirmer la création des artefacts avant distribution.
