"""Per-game state store — modeled on Hydra's per-game status record.

A game traverses: NOT_INSTALLED → DOWNLOADING → EXTRACTING → INSTALLED
                  INSTALLED → RUNNING → INSTALLED (playtime +1/s while alive)
"""
from dataclasses import dataclass, field, asdict
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path
from typing import Optional
import json
import os
import tempfile
import threading


class Status(str, Enum):
    NOT_INSTALLED = "not_installed"
    DOWNLOADING = "downloading"
    EXTRACTING = "extracting"
    INSTALLED = "installed"
    RUNNING = "running"
    ERROR = "error"


@dataclass
class GameState:
    slug: str
    status: str = Status.NOT_INSTALLED.value
    install_path: Optional[str] = None
    executable_path: Optional[str] = None

    download_bytes: int = 0
    download_total: int = 0
    download_speed: float = 0.0
    extract_percent: int = 0

    playtime_seconds: int = 0
    last_played: Optional[str] = None
    first_played: Optional[str] = None

    install_size_bytes: int = 0
    pinned: bool = False
    error_message: Optional[str] = None
    updated_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat())

    def to_dict(self):
        return asdict(self)


class StateStore:
    """Thread-safe per-game state persistence to <games_dir>/state.json."""

    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._states: dict[str, GameState] = {}
        self._load()

    def _load(self):
        if not self.path.exists():
            return
        try:
            raw = json.loads(self.path.read_text())
        except Exception:
            return
        for slug, d in raw.items():
            try:
                if isinstance(d, str):
                    # legacy format: slug -> install_path
                    st = GameState(slug=slug, install_path=d,
                                   status=Status.INSTALLED.value)
                elif isinstance(d, dict):
                    fields = {k: v for k, v in d.items()
                              if k in GameState.__dataclass_fields__}
                    fields.setdefault("slug", slug)
                    st = GameState(**fields)
                else:
                    continue
                self._states[slug] = st
            except Exception:
                continue

    def _save(self):
        data = {s: gs.to_dict() for s, gs in self._states.items()}
        fd, tmp = tempfile.mkstemp(dir=str(self.path.parent))
        try:
            with os.fdopen(fd, "w") as f:
                json.dump(data, f, indent=2)
            os.replace(tmp, self.path)
        except Exception:
            try:
                os.unlink(tmp)
            except Exception:
                pass

    def get(self, slug: str) -> GameState:
        with self._lock:
            if slug not in self._states:
                self._states[slug] = GameState(slug=slug)
            return self._states[slug]

    def update(self, slug: str, **kwargs) -> GameState:
        with self._lock:
            gs = self.get(slug)
            for k, v in kwargs.items():
                if hasattr(gs, k):
                    setattr(gs, k, v)
            gs.updated_at = datetime.now(timezone.utc).isoformat()
            self._save()
            return gs

    def all(self) -> dict[str, GameState]:
        with self._lock:
            return dict(self._states)

    def remove(self, slug: str):
        with self._lock:
            self._states.pop(slug, None)
            self._save()
