# Version Windows de Plain OS (.exe)

Plain OS peut aussi être livré comme une **application Windows x64**. Ce n'est
pas une conversion de Debian en `.exe` : l'installateur contient l'application
Electron et tourne sous Windows 10/11 64 bits.

## Deux fichiers `.exe`

La compilation produit deux variantes :

- **`Plain.OS-Setup-0.1.2-x64.exe`** — installateur Windows par utilisateur,
  avec raccourcis Bureau et menu Démarrer ;
- **`Plain.OS-Portable-0.1.2-x64.exe`** — version portable, sans installation.

Les noms peuvent évoluer avec le numéro de version. Aucun certificat de code
signé n'est configuré ; Windows SmartScreen peut donc afficher un avertissement
« éditeur inconnu » au premier lancement.

## Télécharger les `.exe`

La version publiée est disponible dans les [releases GitHub](https://github.com/nxfrz/PLAIN-CONSOLE/releases/latest). Téléchargez l'installateur ou la version portable depuis la section **Assets**.

Le workflow **Windows executables** construit aussi les `.exe` pour les pull
requests et les commits sur `main`. Ces artefacts de CI se trouvent dans la
page **Actions** correspondante et expirent après 30 jours. Les releases taguées
`plain-os-vX.Y.Z` conservent les exécutables dans leurs assets.

## Construire soi-même sous Windows

Installez Node.js 22 (x64), clonez le dépôt, puis dans PowerShell :

```powershell
cd plain-os
npm ci
npm test
npm run dist:win
```

Les fichiers sont produits dans `plain-os/release/`. Pour ne produire qu'une
variante :

```powershell
npm run dist:win:nsis
npm run dist:win:portable
```

La compilation croisée de Windows depuis Linux n'est pas utilisée : le
workflow effectue la construction sur un runner Windows propre.

## Fonctionnalités selon le système

- La version Windows peut ajouter et lancer des programmes **Windows `.exe`**
  que vous choisissez dans la bibliothèque.
- Elle peut afficher et lancer les jeux déjà installés dans la bibliothèque
  locale NinoGames. Le chemin standard est
  `%APPDATA%\NinoGames\sudata.json` ; en mode portable, choisissez `sudata.json`
  dans les paramètres.
- Elle ne lance pas les AppImage ni les binaires Linux.
- L'ISO Debian conserve son rôle : elle lance les programmes Linux x86_64 et
  les AppImage compatibles, pas les jeux Windows (Wine/Proton ne sont pas
  inclus).
- Le catalogue récupère les fiches SteamRIP et AnkerGames par réseau, ouvre
  uniquement leurs pages web et n'embarque aucun fichier de jeu ; Plain OS
  n'installe aucun jeu de ces listes.
- Le bouton « Éteindre le PC » reste réservé à l'ISO live Linux ; sous Windows,
  on peut quitter ou redémarrer l'interface sans demander l'arrêt de Windows.

## Écran d’accueil et diagnostics

À partir de la version 0.1.2, Plain OS ouvre directement l’onglet **Catalogue**,
sans écran de démarrage. Si le catalogue ne s’initialise pas, un message s’affiche
dans l’onglet et les erreurs sont consignées dans
`%APPDATA%\plain-os\logs\startup.log` (dossier `userData` de l’application).
Si un problème persiste, envoyez ce journal et indiquez si vous utilisez
l’installateur ou la version portable.

Les jeux, la saisie au clavier et la navigation manette n'ont pas encore été
validés de bout en bout sur une machine Windows réelle. Les tests unitaires ne
remplacent pas cette vérification.
