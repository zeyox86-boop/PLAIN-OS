# Intégration NinoGames dans Plain OS

Le dépôt [`nino-exe/ninogames`](https://github.com/nino-exe/ninogames) contient
le code d'un lanceur Windows, pas les fichiers des jeux ni un manifeste de jeux
à distribuer. Plain OS n'en télécharge et n'en redistribue aucun.

## Jeux déjà installés (Windows)

Plain OS peut lire en lecture seule la bibliothèque locale NinoGames et afficher
ses jeux installés dans **Bibliothèque**. Il utilise le fichier par défaut
`%APPDATA%\NinoGames\sudata.json`. En mode portable, NinoGames place ses
fichiers dans `NinoGamesData\sudata.json`, à côté de son exécutable portable ;
choisissez ce fichier dans **Paramètres → Bibliothèque NinoGames → Parcourir…**
ou via **Configurer NinoGames…** dans la barre latérale. Le même sélecteur
permet de choisir le fichier d’une autre installation.

L’Accueil affiche les jeux NinoGames installés dans une rangée **Prêts à
jouer** : sélectionnez une carte pour lancer directement son `.exe`. Ils restent
visibles même si les listes SteamRIP ou AnkerGames sont disponibles. Si aucun
jeu n’est détecté et que les listes en ligne échouent, l’Accueil propose de
choisir `sudata.json`. Le bouton **Actualiser** de la Bibliothèque relit les
deux bibliothèques.

Seules les entrées marquées comme installées, avec un `.exe` existant sous leur
dossier d'installation, sont proposées. Plain OS lance ce `.exe` après votre
sélection, sans modifier le fichier `sudata.json` ni télécharger le jeu.
Cette intégration nécessite la version Windows de Plain OS ; l'ISO Linux ne
lance pas les exécutables Windows.

## Mise à jour du lanceur

L'onglet **Mises à jour** lit le `version.json` du dépôt configuré (par défaut
`nino-exe/ninogames`), affiche la dernière version publiée et ses notes, puis
ouvre sa page de release. Cela concerne **le lanceur NinoGames seulement**.
Plain OS ne l'installe pas automatiquement et ne gère pas les mises à jour
individuelles des jeux.

## Multijoueur local

L’onglet **Multijoueur** recherche uniquement dans les dossiers des jeux déjà
installés les exécutables et marqueurs de ces six configurations NinoGames :
IW4x, H1-Mod, CoD4x, CoD2x, RageCoop/GTA V et GTA Connected/GTA IV. Le bouton
**Lancer le mod** n’apparaît que si les fichiers attendus sont présents. Les
cartes non détectées restent désactivées; Plain OS ne télécharge ni jeux, ni
mods, ni composants de jeu.

Pour créer ou rejoindre une party, Plain OS utilise EasyTier et le relais
`tcp://225284.xyz:11010` repris de la configuration NinoGames. L’archive EasyTier
officielle n’est téléchargée qu’après action de l’utilisateur, dans les données
de Plain OS. Le core est démarré directement par l’utilisateur courant : il
n’y a ni `Start-Process -Verb RunAs`, ni invite UAC, ni arrêt global d’un
processus EasyTier tiers. Si Windows refuse la création de l’adaptateur virtuel,
la connexion échoue explicitement; Plain OS ne contourne pas cette permission.

L’hébergement GTA V et GTA IV exige également que le serveur dédié soit déjà
présent : RageCoop dans le dossier du jeu, ou GTA Connected dans
`%APPDATA%\\NinoGames\\gtac-server`. Aucun serveur ne sera téléchargé. Pour
RageCoop, l’adresse est préremplie et le joueur ouvre le menu F9 pour se
connecter; GTA Connected est lancé avec son URI de connexion. Les jeux et mods
sont exécutés par leurs propres `.exe` installés.

Le flux est réservé à l’application Windows. L’ISO Debian ne lance pas les
exécutables Windows et aucune compatibilité Wine/Proton n’est revendiquée. La
configuration et les flux de party ont été adaptés du dépôt
[`nino-exe/NinoGames`](https://github.com/nino-exe/NinoGames) avec l’autorisation
fournie par l’utilisateur; aucun binaire de jeu ou de mod NinoGames n’est
redistribué.
