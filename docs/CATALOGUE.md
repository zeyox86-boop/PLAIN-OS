# Le catalogue Plain OS

Le catalogue rassemble deux vues distinctes :

- les listes de fiches publiques de **SteamRIP** et **AnkerGames**, récupérées
  depuis leurs pages de liste ;
- les entrées d'un manifeste JSON distant ou local, que vous contrôlez.

Les fiches SteamRIP et AnkerGames ouvrent uniquement la page de jeu du site
concerné. Ce ne sont pas des URL directes de fichiers : Plain OS ne résout pas
les liens de téléchargement de ces pages et ne télécharge ni n'installe les jeux
qui y sont référencés. Vérifiez les droits applicables, la provenance des
fichiers et la sécurité des pages avant toute action externe.

## Sources SteamRIP et AnkerGames

- SteamRIP : index A–Z `steamrip.com/games-list-page/`.
- AnkerGames : pages paginées `ankergames.net/games-list?page=N` (jusqu'à la
  limite de pagination définie dans l'application).
- Les listes sont mises en cache six heures dans les données utilisateur. Si
  une actualisation échoue, Plain OS conserve et affiche le dernier cache
  disponible.
- La recherche, le filtre par source et la pagination permettent de parcourir
  les listes. Une fiche AnkerGames peut afficher sa couverture hébergée par le
  site ; SteamRIP ne fournit pas toujours de couverture dans son index.
- Le HTML des pages de liste est analysé dans le processus principal. Les URL
  récupérées sont limitées aux domaines de ces deux sources et les redirections
  hors domaine sont refusées.

Cette intégration est distincte de la bibliothèque locale NinoGames. Celle-ci
reste en lecture seule et aucun jeu déjà installé n'est modifié.

## Format d'un manifeste JSON personnel

```json
{
  "name": "Mon catalogue",
  "version": "1",
  "updated": "2026-12-12",
  "games": [
    {
      "id": "mon-jeu",
      "title": "Mon Jeu",
      "kind": "appimage",
      "url": "https://exemple.org/mon-jeu.AppImage",
      "sha256": "8f1e…(64 chiffres hexadécimaux)",
      "cover": "https://exemple.org/couverture.png",
      "description": "Un jeu que je possède.",
      "source": "catalogue-perso"
    },
    {
      "id": "fiche-externe",
      "title": "Une fiche web",
      "kind": "external",
      "externalUrl": "https://exemple.org/jeu",
      "source": "site du projet"
    },
    {
      "id": "vieux-jeu",
      "title": "Vieux Jeu",
      "kind": "linux",
      "path": "/home/plain/Games/vieux-jeu"
    }
  ]
}
```

Champs d'un jeu :

| Champ | Obligatoire | Description |
|---|---|---|
| `id` | oui | Identifiant unique (stable) |
| `title` | oui | Nom affiché |
| `kind` | non | `appimage`, `linux`, `catalog`, `windows` ou `external` (défaut `linux`) ; `windows` est réservé à l'application `.exe` |
| `url` | pour un fichier distant | URL de téléchargement direct ; vérifiée par `sha256` si fourni |
| `path` | pour un jeu local | Chemin local : ajouté à la bibliothèque sans téléchargement |
| `externalUrl` | pour `kind: "external"` | Page web HTTPS ; elle s'ouvre dans le navigateur et n'est pas téléchargée |
| `sha256` | non | Empreinte vérifiée après le téléchargement d'une URL directe |
| `cover` | non | Image de couverture (URL) |
| `description` | non | Texte affiché |
| `source` | non | Nom de la source (informatif) |

## Autres catalogues JSON

1. l'URL enregistrée dans **Paramètres → URL du catalogue** (défaut :
   `https://raw.githubusercontent.com/nxfrz/PLAIN-CONSOLE/main/catalog/manifest.json`) ;
2. un fichier local, via **Catalogue → Choisir un manifeste local…**.

Les jeux JSON de type fichier (`url`) conservent le flux d'installation existant
avec confirmation et contrôle SHA-256 si une empreinte est fournie. Une entrée
`external` ouvre seulement sa page web.

## Ajouter ses propres jeux

### Sans téléchargement depuis le catalogue
Copiez le binaire dans `~/Games`, puis dans l'interface :
**Bibliothèque → Ajouter un jeu**, choisissez le fichier et validez le titre.

### Avec catalogue JSON
1. créez un manifeste (voir `catalog/example.manifest.json`) ;
2. hébergez-le (dépôt GitHub ou serveur personnel) ;
3. renseignez son URL dans Paramètres, puis **Catalogue → Actualiser les sources**.

### Convertir une simple liste en manifeste

```bash
node plain-os/bin/make-catalog.mjs "Mes jeux" liste-jeux.json > catalog/mon-catalogue.json
```

`liste-jeux.json` est un tableau d'objets `{ "id", "title", "kind", "url"/"path",
"sha256", "cover", "description" }`.

## Limites

- les pages de listes et les fiches de jeu peuvent changer de structure ;
- la disponibilité des sources dépend de la connexion réseau, des règles des
  sites et de leurs protections ;
- Plain OS n'audite pas la légalité, la licence ni la sécurité des jeux listés ;
- aucune fiche SteamRIP ou AnkerGames n'est transformée en lien de fichier,
  téléchargée ou installée par Plain OS ;
- l'import de bibliothèque NinoGames reste en lecture seule.
