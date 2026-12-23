"""Installation pipeline — Hydra-style orchestration.

    pick_host(downloads) → download each part → extract → find exe → INSTALLED
"""
from pathlib import Path
from typing import Callable, Optional
from urllib.parse import urlparse

from config import Config
from downloader import DownloadManager, detect_host
from extractor import extract_all, dir_size
from exe_finder import find_exe
from state import StateStore, Status


def pick_host_downloads(downloads: list[dict]) -> list[dict]:
    """Pick one host group (all parts from the same mirror)."""
    if not downloads:
        return []
    by_host: dict[str, list[dict]] = {}
    for dl in downloads:
        by_host.setdefault(dl.get("host") or "unknown", []).append(dl)
    # Host with most parts = complete set
    return max(by_host.values(), key=len)


def _basename(idx: int, url: str) -> str:
    ext = Path(urlparse(url).path).suffix
    name = f"part{idx:02d}"
    if ext and ext.lower() in (".zip", ".rar", ".7z", ".tar", ".gz"):
        name += ext
    return name


class Installer:
    def __init__(self, cfg: Config, store: StateStore,
                 on_progress: Optional[Callable[[str, int, int, float], None]] = None,
                 on_log: Optional[Callable[[str], None]] = None,
                 on_done: Optional[Callable[[bool, str], None]] = None):
        self.cfg = cfg
        self.store = store
        self.on_progress = on_progress or (lambda *a, **k: None)
        self.on_log = on_log or (lambda m: None)
        self.on_done = on_done or (lambda *a: None)
        self.downloader = DownloadManager()
        self._cancelled = False

    def cancel(self):
        self._cancelled = True

    def install(self, game, password: str = ""):
        slug = game.slug
        install_root = Path(self.cfg.games_dir) / slug
        parts_dir = install_root / "_parts"
        game_dir = install_root / "game"
        parts_dir.mkdir(parents=True, exist_ok=True)
        game_dir.mkdir(parents=True, exist_ok=True)
        self.store.update(slug, status=Status.DOWNLOADING.value,
                          install_path=str(game_dir), error_message=None)

        dls = pick_host_downloads(game.downloads)
        if not dls:
            self.store.update(slug, status=Status.ERROR.value,
                              error_message="no download links")
            self.on_done(False, "no download links")
            return

        self.on_log(f"[{slug}] {len(dls)} parts from "
                    f"{dls[0].get('host', '?')}")

        total_bytes = 0
        for i, dl in enumerate(dls, 1):
            if self._cancelled:
                self.store.update(slug, status=Status.ERROR.value,
                                  error_message="cancelled")
                self.on_done(False, "cancelled")
                return
            url = dl["url"]
            base = _basename(i, url)

            def _cb(done, total, speed, gi=i):
                self.on_progress(f"part {gi}/{len(dls)}",
                                 done, total, speed)

            result = self.downloader.download(
                url, parts_dir, base, on_progress=_cb,
                cancel_check=lambda: self._cancelled)
            if result and result.exists():
                total_bytes += result.stat().st_size
                self.store.update(slug,
                                  download_bytes=total_bytes,
                                  download_total=total_bytes)
                self.on_log(f"[{slug}] part {i} ok ({result.name})")
            else:
                self.on_log(f"[{slug}] part {i} failed → browser fallback")

        # Extraction
        self.store.update(slug, status=Status.EXTRACTING.value)
        self.on_log(f"[{slug}] extracting")

        def _ext_cb(pct):
            self.store.update(slug, extract_percent=pct)
            self.on_progress("extract", pct, 100, 0)

        ok = extract_all(parts_dir, game_dir, password=password,
                         on_progress=_ext_cb,
                         cancel_check=lambda: self._cancelled)
        if not ok:
            self.store.update(slug, status=Status.ERROR.value,
                              error_message="extraction failed")
            self.on_done(False, "extraction failed")
            return

        # Find exe
        self.on_log(f"[{slug}] finding exe")
        exe = find_exe(game_dir, game.title)
        size_bytes = dir_size(game_dir)

        if exe:
            self.on_log(f"[{slug}] exe: {exe.relative_to(game_dir)}")
            self.store.update(
                slug,
                status=Status.INSTALLED.value,
                executable_path=str(exe),
                install_size_bytes=size_bytes,
            )
            self.on_done(True, f"installed — {exe.name}")
        else:
            self.on_log(f"[{slug}] no exe detected")
            self.store.update(
                slug,
                status=Status.INSTALLED.value,
                executable_path=None,
                install_size_bytes=size_bytes,
            )
            self.on_done(True, "installed (exe not detected — set manually)")
