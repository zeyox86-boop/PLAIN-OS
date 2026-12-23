"""Process runner with live playtime tracking (Hydra's process watcher)."""
import os
import subprocess
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Optional

from state import StateStore, Status


class RunningGame:
    def __init__(self, slug: str, proc: subprocess.Popen,
                 store: StateStore,
                 on_exit: Optional[Callable[[str, int], None]] = None):
        self.slug = slug
        self.proc = proc
        self.store = store
        self.on_exit = on_exit
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._watch, daemon=True)
        self._thread.start()

    @property
    def pid(self) -> int:
        return self.proc.pid

    def is_alive(self) -> bool:
        return self.proc.poll() is None

    def kill(self):
        try:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        except Exception:
            pass
        self._stop.set()

    def _watch(self):
        while not self._stop.is_set():
            rc = self.proc.poll()
            if rc is not None:
                gs = self.store.get(self.slug)
                self.store.update(
                    self.slug,
                    status=Status.INSTALLED.value,
                    playtime_seconds=(gs.playtime_seconds or 0) + 1,
                    last_played=datetime.now(timezone.utc).isoformat(),
                )
                if self.on_exit:
                    self.on_exit(self.slug, rc)
                return
            gs = self.store.get(self.slug)
            self.store.update(
                self.slug,
                playtime_seconds=(gs.playtime_seconds or 0) + 1,
            )
            self._stop.wait(1.0)


class Runner:
    def __init__(self, store: StateStore):
        self.store = store
        self._running: dict[str, RunningGame] = {}
        self._lock = threading.RLock()

    def launch(self, slug: str, exe: Path, args: list[str] | None = None,
               on_exit: Optional[Callable[[str, int], None]] = None
               ) -> Optional[RunningGame]:
        with self._lock:
            ex = self._running.get(slug)
            if ex and ex.is_alive():
                return ex
        try:
            proc = subprocess.Popen(
                [str(exe)] + (args or []),
                cwd=str(exe.parent),
                creationflags=0x00000008 if os.name == "nt" else 0,
            )
        except Exception:
            return None

        gs = self.store.get(slug)
        update = {"status": Status.RUNNING.value}
        if not gs.first_played:
            update["first_played"] = datetime.now(timezone.utc).isoformat()
        self.store.update(slug, **update)

        def _on_exit(s, rc):
            with self._lock:
                self._running.pop(s, None)
            if on_exit:
                on_exit(s, rc)

        rg = RunningGame(slug, proc, self.store, on_exit=_on_exit)
        with self._lock:
            self._running[slug] = rg
        return rg

    def kill(self, slug: str):
        with self._lock:
            rg = self._running.get(slug)
        if rg:
            rg.kill()

    def is_running(self, slug: str) -> bool:
        with self._lock:
            rg = self._running.get(slug)
        return bool(rg and rg.is_alive())

    def running_slugs(self) -> list[str]:
        with self._lock:
            return [s for s, rg in self._running.items() if rg.is_alive()]
