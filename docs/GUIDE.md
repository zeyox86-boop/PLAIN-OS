# Guide : construire, tester et copier Plain OS

> **Statut de validation** : les scripts et la configuration sont fournis ;
> l'ISO n'a pas été construite ni démarrée dans ce sandbox (pas de
> `live-build`/QEMU). Il faut donc valider les étapes sur une machine Debian.
> Une clé USB Plain OS est actuellement **sans persistance** : les données
> ajoutées pendant une session live sont perdues au redémarrage.

## 1. Prérequis

Sur Debian 12 (bookworm) ou une distribution équivalente :

```bash
sudo apt update
sudo apt install live-build curl unzip qemu-system-x86 qemu-utils ovmf
```

- `live-build`, `curl`, `unzip` sont utilisés pour l'ISO et l'installation
  d'Electron ;
- QEMU sert au test ; `ovmf` est facultatif et nécessaire seulement pour le
  test UEFI ;
- une connexion vers les miroirs Debian et les releases GitHub est requise,
  sauf si l'archive Electron est pré-téléchargée.

## 2. Construire `Plain.iso`

Depuis la racine du dépôt :

```bash
sudo ./scripts/build-iso.sh
```

Le script prépare l'application, le manifeste et les ressources de marque,
configure live-build (Debian bookworm, image `iso-hybrid`), puis lance `lb
build`. La construction prend généralement plusieurs dizaines de minutes.
Le résultat attendu est `dist/Plain.iso`.

Le hook `build/config/hooks/9990-plain-os.chroot.sh` :

- télécharge Electron 45.7.0 depuis GitHub (ou utilise une archive fournie) ;
- crée l'utilisateur auto-connecté `plain` (mot de passe initial `plain`, à changer si vous distribuez l'image) et son dossier `~/Games` ;
- configure le lancement de l'interface au démarrage de `tty1` via `startx` ;
- installe un wrapper sudo limité aux actions redémarrer/éteindre ;
- règle la locale française et le fuseau `Europe/Paris`.

NetworkManager est activé ; Ethernet avec DHCP devrait se connecter, mais ce
comportement reste à vérifier sur l'image. Le Wi-Fi n'est pas configuré
automatiquement et l'interface Plain n'a pas d'écran réseau. Vous pouvez
essayer sur `tty2` (`Ctrl+Alt+F2`) après connexion `plain` / `plain` :

```bash
nmcli device wifi list
nmcli device wifi connect "Nom du réseau" password "Mot de passe"
```

Revenez à l'interface avec `Ctrl+Alt+F1`. Les droits polkit de connexion Wi-Fi
restent à vérifier ; cette procédure n'est pas validée. Le mot de passe initial
du compte est `plain`; changez-le si vous distribuez l'image.

### Utiliser une archive Electron locale

Si les releases GitHub ne sont pas accessibles pendant le build, fournissez
l'archive Linux x64 d'Electron :

```bash
sudo PLAIN_OS_ELECTRON_ZIP=/chemin/electron-v45.7.0-linux-x64.zip ./scripts/build-iso.sh
```

Le script copie l'archive dans l'arborescence live-build avant l'exécution du
hook. Pour changer la version téléchargée :

```bash
sudo PLAIN_OS_ELECTRON_VERSION=45.7.0 ./scripts/build-iso.sh
```

## 3. Tester dans QEMU

Test graphique (recommandé pour valider l'interface) :

```bash
./scripts/test-vm.sh
# ou explicitement en UEFI :
./scripts/test-vm.sh --uefi
```

Pour utiliser une autre ISO : `./scripts/test-vm.sh chemin/Plain.iso`.
Le mode `--nographic` est disponible pour les diagnostics de démarrage, mais
il ne permet pas de voir ni de valider l'interface Electron :

```bash
./scripts/test-vm.sh --nographic
```

À vérifier dans la VM graphique avant de déclarer l'image terminée :

1. l'auto-login mène à l'écran Plain en plein écran, sans bureau ;
2. les vues Bibliothèque, Catalogue, Mises à jour et Paramètres s'affichent ;
3. ajouter puis lancer un exécutable Linux et une AppImage de test ;
4. vérifier les messages d'erreur quand un programme ou une URL est invalide ;
5. tester le réseau/audio ; brancher et tester la manette séparément (mapping
   encore expérimental).

La suite Node des modules est indépendante de ce test :

```bash
cd plain-os && npm test
```

## 4. Copier l'ISO sur une clé USB

**La clé entière sera écrasée.** Le script vérifie que la cible est un disque,
qu'elle est assez grande et qu'elle n'est pas le disque racine du système en
cours d'utilisation. Vérifiez néanmoins attentivement le modèle et la taille
avec `lsblk`.

Mode interactif :

```bash
sudo ./scripts/flash-usb.sh
```

Ou en indiquant l'ISO et le disque entier (par exemple `/dev/sdb`, jamais
`/dev/sdb1`) :

```bash
sudo ./scripts/flash-usb.sh dist/Plain.iso /dev/sdX
```

Pour un disque non marqué amovible, le script refuse par défaut. Le forçage
est dangereux et explicite :

```bash
sudo env I_UNDERSTAND=1 ./scripts/flash-usb.sh dist/Plain.iso /dev/sdX
```

Attendez la fin du `dd` et le message de confirmation avant de retirer la clé.
Puis sélectionnez USB dans le menu de démarrage BIOS/UEFI du PC.

## 5. Données et persistance

La persistance sur la clé n'est **pas implémentée**. Dans une session, la
bibliothèque est enregistrée dans `/home/plain/.plain-os` et les fichiers de
jeux peuvent être placés dans `/home/plain/Games`, mais sans couche de
persistance live-build, ces changements disparaissent au prochain démarrage.
Le script `flash-usb.sh` ne crée pas de partition de persistance.

## 6. Mises à jour et compatibilité

- **Mettre à jour Plain OS** : reconstruire `Plain.iso`, puis re-flasher la
  clé. L'interface peut vérifier une version et télécharger une archive, mais
  elle ne l'installe pas.
- **NinoGames** : la vue Mises à jour affiche la version publiée du lanceur et
  ouvre sa page de release. Sous Windows, Plain OS peut aussi lire et lancer les
  jeux déjà installés depuis la bibliothèque locale ; il ne télécharge ni ne
  met à jour les jeux.
- **Jeux pris en charge** : exécutables Linux x86_64 et certaines AppImage.
  Les jeux Windows ne fonctionnent pas (Wine/Proton absents).

Voir [COMPATIBILITE.md](COMPATIBILITE.md) pour les limites et
[CATALOGUE.md](CATALOGUE.md) pour ajouter ses propres fichiers.
