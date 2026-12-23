"""Library: loads scraped catalog + attaches persistent GameState."""
import json
import re
import shutil
from pathlib import Path

from config import Config
from state import StateStore, GameState, Status


def slugify(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-") or "unknown"


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


class Game:
    def __init__(self, raw: dict, state: GameState):
        self.raw = raw
        self.state = state
        self.slug = raw.get("slug") or state.slug or slugify(
            raw.get("title", "unknown"))
        self.title = raw.get("title") or self.slug.replace("-", " ").title()
        self.source = raw.get("source") or "unknown"
        self.url = raw.get("url", "")
        self.cover = raw.get("cover")
        self.screenshots = raw.get("screenshots") or []
        self.description = raw.get("description") or ""
        self.details = raw.get("details") or {}
        self.requirements = raw.get("requirements") or {}
        self.size = raw.get("size")
        self.downloads = raw.get("downloads") or []
        self.trailer = raw.get("trailer")

    @property
    def is_installed(self) -> bool:
        return self.state.status in (Status.INSTALLED.value,
                                     Status.RUNNING.value)

    @property
    def is_running(self) -> bool:
        return self.state.status == Status.RUNNING.value

    @property
    def genres(self):
        return self.details.get("genres") or []


class Library:
    def __init__(self, cfg: Config, store: StateStore | None = None):
        self.cfg = cfg
        self.state_path = Path(cfg.games_dir) / "state.json"
        self.store = store or StateStore(self.state_path)
        self._catalog: dict[str, Game] = {}
        self._load_catalog()
        self._reconcile_folders()

    def _load_catalog(self):
        raw_games = []
        cat_dir = Path(self.cfg.catalog_dir)
        if cat_dir.exists():
            for p in cat_dir.rglob("*.json"):
                if p.name in ("state.json", "config.json"):
                    continue
                try:
                    d = json.loads(p.read_text(encoding="utf-8"))
                except Exception:
                    continue
                if isinstance(d, dict) and "games" in d:
                    raw_games.extend(d["games"])
                elif isinstance(d, dict) and "title" in d and "url" in d:
                    raw_games.append(d)
        for name in ("steamrip.json", "ankergames.json"):
            p = cat_dir.parent / name
            if p.exists():
                try:
                    d = json.loads(p.read_text(encoding="utf-8"))
                    raw_games.extend(d.get("games", []))
                except Exception:
                    pass

        seen = set()
        for g in raw_games:
            if not isinstance(g, dict) or "url" not in g:
                continue
            slug = g.get("slug") or slugify(g.get("title", "unknown"))
            if slug in seen:
                continue
            seen.add(slug)
            g["slug"] = slug
            state = self.store.get(slug)
            self._catalog[slug] = Game(g, state)

    def _reconcile_folders(self):
        """If a folder exists in games_dir but not in state → auto-mark installed."""
        games_dir = Path(self.cfg.games_dir)
        if not games_dir.exists():
            return
        for d in games_dir.iterdir():
            if not d.is_dir() or d.name.startswith("_"):
                continue
            if d.name in self._catalog and not self._catalog[d.name].is_installed:
                game_dir = d / "game"
                if game_dir.exists():
                    self.store.update(
                        d.name, status=Status.INSTALLED.value,
                        install_path=str(game_dir))

    def all_games(self) -> list[Game]:
        return sorted(self._catalog.values(),
                      key=lambda g: g.title.lower())

    def search(self, query: str) -> list[Game]:
        q = _norm(query)
        if not q:
            return self.all_games()
        return sorted(
            [g for g in self._catalog.values()
             if q in _norm(f"{g.title} {g.source} {' '.join(g.genres)}")],
            key=lambda g: g.title.lower())

    def get(self, slug: str) -> Game | None:
        return self._catalog.get(slug)

    def uninstall(self, slug: str):
        gs = self.store.get(slug)
        if gs.install_path:
            parent = Path(gs.install_path).parent
            try:
                shutil.rmtree(parent, ignore_errors=True)
            except Exception:
                pass
        self.store.update(
            slug,
            status=Status.NOT_INSTALLED.value,
            install_path=None,
            executable_path=None,
            install_size_bytes=0,
            download_bytes=0, download_total=0,
            extract_percent=0,
            error_message=None,
        )
