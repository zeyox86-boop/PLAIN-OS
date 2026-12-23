"""Main UI — PyQt6. Hydra-style state badges + playtime + process control."""
import os
import subprocess
import sys
import hashlib
import threading
from pathlib import Path

from PyQt6.QtCore import Qt, QThread, pyqtSignal, QTimer, QSize
from PyQt6.QtGui import QPixmap
from PyQt6.QtWidgets import (
    QApplication, QMainWindow, QWidget, QVBoxLayout, QHBoxLayout,
    QLabel, QPushButton, QLineEdit, QComboBox, QScrollArea, QGridLayout,
    QSplitter, QFrame, QProgressBar, QMessageBox, QStatusBar,
    QInputDialog, QFileDialog, QMenu,
)

from config import Config, COVERS_DIR
from library import Library, Game
from state import Status, StateStore
from installer import Installer
from exe_finder import find_exe
from runner import Runner


def _fmt_bytes(n: int) -> str:
    if n <= 0:
        return "0 B"
    for u in ("B", "KB", "MB", "GB", "TB"):
        if n < 1024:
            return f"{n:.1f} {u}"
        n /= 1024
    return f"{n:.1f} PB"


def _fmt_time(sec: int) -> str:
    if sec < 60:
        return f"{sec}s"
    if sec < 3600:
        return f"{sec // 60}m {sec % 60}s"
    return f"{sec // 3600}h {(sec % 3600) // 60}m"


class ImageLoader:
    _cache: dict[str, QPixmap] = {}

    @classmethod
    def get(cls, url: str) -> QPixmap | None:
        if not url:
            return None
        if url in cls._cache:
            return cls._cache[url]
        fn = hashlib.md5(url.encode()).hexdigest() + ".img"
        path = COVERS_DIR / fn
        if path.exists():
            p = QPixmap(str(path))
            if not p.isNull():
                cls._cache[url] = p
                return p
        try:
            import requests
            r = requests.get(url, timeout=10,
                             headers={"User-Agent": "Mozilla/5.0"})
            if r.status_code == 200 and len(r.content) < 5 * 1024 * 1024:
                path.write_bytes(r.content)
                p = QPixmap()
                p.loadFromData(r.content)
                if not p.isNull():
                    cls._cache[url] = p
                    return p
        except Exception:
            pass
        return None


class CoverThread(QThread):
    ready = pyqtSignal(str, QPixmap)

    def __init__(self, urls: list[str]):
        super().__init__()
        self.urls = [u for u in urls if u]

    def run(self):
        for u in self.urls:
            p = ImageLoader.get(u)
            if p:
                self.ready.emit(u, p)


class InstallWorker(QThread):
    progress = pyqtSignal(str, str, int, int, float)  # slug, phase, done, tot, speed
    log = pyqtSignal(str)
    done = pyqtSignal(bool, str)

    def __init__(self, cfg: Config, store: StateStore, game: Game,
                 password: str = ""):
        super().__init__()
        self.cfg = cfg
        self.store = store
        self.game = game
        self.password = password
        self._installer: Installer | None = None

    def cancel(self):
        if self._installer:
            self._installer.cancel()

    def run(self):
        self._installer = Installer(
            self.cfg, self.store,
            on_progress=lambda phase, d, t, s: self.progress.emit(
                self.game.slug, phase, d, t, s),
            on_log=lambda m: self.log.emit(m),
            on_done=lambda ok, msg: self.done.emit(ok, msg),
        )
        self._installer.install(self.game, password=self.password)


class GameCard(QFrame):
    clicked = pyqtSignal(object)

    def __init__(self, game: Game):
        super().__init__()
        self.game = game
        self.setFrameShape(QFrame.Shape.StyledPanel)
        self.setFixedSize(200, 300)
        self.setStyleSheet(
            "QFrame { background: #1e1e1e; border-radius: 6px; }"
            "QFrame:hover { background: #2a2a2a; }")
        self.setCursor(Qt.CursorShape.PointingHandCursor)

        lay = QVBoxLayout(self)
        lay.setContentsMargins(6, 6, 6, 6)
        lay.setSpacing(4)

        self.cover = QLabel()
        self.cover.setFixedSize(188, 220)
        self.cover.setScaledContents(True)
        self.cover.setStyleSheet("background: #111; border-radius: 4px;")
        lay.addWidget(self.cover)

        self.title = QLabel(game.title)
        self.title.setWordWrap(True)
        self.title.setStyleSheet(
            "color: #eee; font-size: 12px; font-weight: 600;")
        lay.addWidget(self.title)

        self.badge = QLabel("")
        lay.addWidget(self.badge)

        self._refresh_badge()

    def _refresh_badge(self):
        st = self.game.state.status
        if st == Status.RUNNING.value:
            self.badge.setText("▶ RUNNING")
            self.badge.setStyleSheet(
                "color: #6cf; font-size: 10px; font-weight: 700;")
        elif st == Status.INSTALLED.value:
            pt = _fmt_time(self.game.state.playtime_seconds or 0)
            txt = f"● INSTALLED" + (f" · {pt}" if self.game.state.playtime_seconds else "")
            self.badge.setText(txt)
            self.badge.setStyleSheet(
                "color: #6c6; font-size: 10px; font-weight: 700;")
        elif st == Status.DOWNLOADING.value:
            pct = 0
            t = self.game.state.download_total or 0
            if t > 0:
                pct = int(self.game.state.download_bytes * 100 / t)
            self.badge.setText(f"↓ {pct}%")
            self.badge.setStyleSheet(
                "color: #fc6; font-size: 10px; font-weight: 700;")
        elif st == Status.EXTRACTING.value:
            self.badge.setText(f"⚙ {self.game.state.extract_percent}%")
            self.badge.setStyleSheet(
                "color: #fc6; font-size: 10px; font-weight: 700;")
        elif st == Status.ERROR.value:
            self.badge.setText("✗ ERROR")
            self.badge.setStyleSheet(
                "color: #f66; font-size: 10px; font-weight: 700;")
        else:
            self.badge.setText(self.game.source.upper())
            self.badge.setStyleSheet(
                "color: #666; font-size: 10px; letter-spacing: 0.5px;")

    def refresh(self):
        self._refresh_badge()

    def set_cover(self, pix: QPixmap):
        if pix and not pix.isNull():
            self.cover.setPixmap(pix.scaled(
                188, 220,
                Qt.AspectRatioMode.KeepAspectRatioByExpanding,
                Qt.TransformationMode.SmoothTransformation))

    def mousePressEvent(self, e):
        if e.button() == Qt.MouseButton.LeftButton:
            self.clicked.emit(self.game)


class GameDetail(QWidget):
    install_clicked = pyqtSignal(object)
    play_clicked = pyqtSignal(object)
    stop_clicked = pyqtSignal(object)
    uninstall_clicked = pyqtSignal(object)
    open_folder_clicked = pyqtSignal(object)
    set_exe_clicked = pyqtSignal(object)

    def __init__(self):
        super().__init__()
        self.current: Game | None = None
        outer = QVBoxLayout(self)
        outer.setContentsMargins(10, 10, 10, 10)

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setFrameShape(QFrame.Shape.NoFrame)
        outer.addWidget(scroll)
        content = QWidget()
        scroll.setWidget(content)
        lay = QVBoxLayout(content)
        lay.setSpacing(10)

        self.title = QLabel("Sélectionne un jeu")
        self.title.setStyleSheet(
            "color: #fff; font-size: 20px; font-weight: 700;")
        lay.addWidget(self.title)

        self.meta = QLabel("")
        self.meta.setStyleSheet("color: #999; font-size: 12px;")
        lay.addWidget(self.meta)

        self.status_row = QLabel("")
        self.status_row.setStyleSheet(
            "color: #ccc; font-size: 12px; padding: 4px 0;")
        lay.addWidget(self.status_row)

        self.cover = QLabel()
        self.cover.setFixedHeight(220)
        self.cover.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.cover.setStyleSheet("background: #111; border-radius: 6px;")
        lay.addWidget(self.cover)

        self.desc = QLabel("")
        self.desc.setWordWrap(True)
        self.desc.setStyleSheet("color: #ccc; font-size: 12px;")
        lay.addWidget(self.desc)

        self.req = QLabel("")
        self.req.setWordWrap(True)
        self.req.setStyleSheet("color: #999; font-size: 11px;")
        lay.addWidget(self.req)

        self.actions = QHBoxLayout()
        self.b_install = QPushButton("Installer")
        self.b_play = QPushButton("Jouer")
        self.b_stop = QPushButton("Arrêter")
        self.b_folder = QPushButton("Dossier")
        self.b_exe = QPushButton("Exe…")
        self.b_uninstall = QPushButton("Désinstaller")
        for b in (self.b_install, self.b_play, self.b_stop,
                  self.b_folder, self.b_exe, self.b_uninstall):
            self.actions.addWidget(b)
            b.setEnabled(False)
        lay.addLayout(self.actions)

        self.b_install.clicked.connect(
            lambda: self.current and self.install_clicked.emit(self.current))
        self.b_play.clicked.connect(
            lambda: self.current and self.play_clicked.emit(self.current))
        self.b_stop.clicked.connect(
            lambda: self.current and self.stop_clicked.emit(self.current))
        self.b_folder.clicked.connect(
            lambda: self.current and self.open_folder_clicked.emit(self.current))
        self.b_exe.clicked.connect(
            lambda: self.current and self.set_exe_clicked.emit(self.current))
        self.b_uninstall.clicked.connect(
            lambda: self.current and self.uninstall_clicked.emit(self.current))

    def show_game(self, game: Game):
        self.current = game
        self.title.setText(game.title)
        d = game.details
        meta = (f"{game.source.upper()}  ·  {d.get('developer', '—')}  ·  "
                f"{d.get('publisher', '—')}  ·  {d.get('release_date', '—')}")
        self.meta.setText(meta)
        self.desc.setText(game.description or "(no description)")

        req = game.requirements or {}
        lines = []
        for k in ("minimum", "recommended"):
            if req.get(k):
                lines.append(f"{k.upper()}: " +
                             " · ".join(f"{kk}={vv}"
                                         for kk, vv in req[k].items()))
        self.req.setText("\n".join(lines) or "")

        if game.cover:
            p = ImageLoader.get(game.cover)
            if p and not p.isNull():
                self.cover.setPixmap(p.scaledToHeight(
                    220, Qt.TransformationMode.SmoothTransformation))

        self.refresh()

    def refresh(self):
        g = self.current
        if not g:
            return
        st = g.state.status
        parts = []
        if st == Status.INSTALLED.value or st == Status.RUNNING.value:
            parts.append(f"{_fmt_time(g.state.playtime_seconds or 0)} de jeu")
            if g.state.last_played:
                parts.append(f"dernier: {g.state.last_played[:16].replace('T', ' ')}")
            if g.state.install_size_bytes:
                parts.append(_fmt_bytes(g.state.install_size_bytes))
            if g.state.executable_path:
                parts.append(Path(g.state.executable_path).name)
            if not g.state.executable_path:
                parts.append("exe non détecté — clique « Exe… »")
        elif st == Status.DOWNLOADING.value:
            d = g.state.download_bytes
            t = g.state.download_total
            s = g.state.download_speed
            parts.append(f"Téléchargement {_fmt_bytes(d)} / {_fmt_bytes(t)}")
            if s:
                parts.append(f"{_fmt_bytes(int(s))}/s")
        elif st == Status.EXTRACTING.value:
            parts.append(f"Extraction {g.state.extract_percent}%")
        elif st == Status.ERROR.value:
            parts.append(f"Erreur : {g.state.error_message or '?'}")
        self.status_row.setText("  ·  ".join(parts))

        installed = st in (Status.INSTALLED.value, Status.RUNNING.value)
        installing = st in (Status.DOWNLOADING.value, Status.EXTRACTING.value)
        running = st == Status.RUNNING.value

        self.b_install.setEnabled(not installed and not installing)
        self.b_play.setEnabled(installed and not running
                               and bool(g.state.executable_path))
        self.b_stop.setEnabled(running)
        self.b_folder.setEnabled(installed)
        self.b_exe.setEnabled(installed)
        self.b_uninstall.setEnabled(installed and not running)


class MainWindow(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("PLAIN-CONSOLE Launcher")
        self.resize(1400, 900)

        self.cfg = Config()
        self.cfg.ensure_dirs()
        self.store = StateStore(Path(self.cfg.games_dir) / "state.json")
        self.library = Library(self.cfg, store=self.store)
        self.runner = Runner(self.store)

        # Top bar
        top = QWidget()
        tl = QHBoxLayout(top)
        tl.setContentsMargins(10, 8, 10, 8)
        self.search = QLineEdit()
        self.search.setPlaceholderText("Rechercher un jeu…")
        self.search.textChanged.connect(self._refresh)
        tl.addWidget(self.search, 3)

        self.filter_cb = QComboBox()
        self.filter_cb.addItems(["Tous", "Installés", "En cours", "SteamRIP",
                                 "AnkerGames"])
        self.filter_cb.currentTextChanged.connect(self._refresh)
        tl.addWidget(self.filter_cb, 1)

        self.refresh_btn = QPushButton("↻ Recharger")
        self.refresh_btn.clicked.connect(self._reload)
        tl.addWidget(self.refresh_btn)

        # Splitter
        splitter = QSplitter(Qt.Orientation.Horizontal)
        self.grid_scroll = QScrollArea()
        self.grid_scroll.setWidgetResizable(True)
        self.grid_widget = QWidget()
        self.grid_layout = QGridLayout(self.grid_widget)
        self.grid_layout.setSpacing(10)
        self.grid_scroll.setWidget(self.grid_widget)
        splitter.addWidget(self.grid_scroll)

        self.detail = GameDetail()
        self.detail.install_clicked.connect(self._install)
        self.detail.play_clicked.connect(self._play)
        self.detail.stop_clicked.connect(self._stop)
        self.detail.uninstall_clicked.connect(self._uninstall)
        self.detail.open_folder_clicked.connect(self._open_folder)
        self.detail.set_exe_clicked.connect(self._set_exe)
        splitter.addWidget(self.detail)
        splitter.setStretchFactor(0, 3)
        splitter.setStretchFactor(1, 2)

        central = QWidget()
        v = QVBoxLayout(central)
        v.setContentsMargins(0, 0, 0, 0)
        v.addWidget(top)
        v.addWidget(splitter)
        self.setCentralWidget(central)

        # Status bar
        self.status = QStatusBar()
        self.setStatusBar(self.status)
        self.pbar = QProgressBar()
        self.pbar.setFixedWidth(220)
        self.pbar.setVisible(False)
        self.status.addPermanentWidget(self.pbar)

        self.workers: list[InstallWorker] = []
        self.cards: dict[str, GameCard] = {}
        self._refresh()

        # QTimer — refresh live playtime/status every 2s
        self.timer = QTimer()
        self.timer.timeout.connect(self._refresh_live)
        self.timer.start(2000)

    def _reload(self):
        self.library = Library(self.cfg, store=self.store)
        self._refresh()

    def _filtered(self) -> list[Game]:
        q = self.search.text()
        games = self.library.search(q)
        filt = self.filter_cb.currentText()
        if filt == "Installés":
            games = [g for g in games if g.is_installed]
        elif filt == "En cours":
            games = [g for g in games if g.state.status in
                     (Status.DOWNLOADING.value, Status.EXTRACTING.value)]
        elif filt == "SteamRIP":
            games = [g for g in games if g.source == "steamrip"]
        elif filt == "AnkerGames":
            games = [g for g in games if g.source == "ankergames"]
        return games

    def _refresh(self):
        while self.grid_layout.count():
            it = self.grid_layout.takeAt(0)
            if it.widget():
                it.widget().deleteLater()
        self.cards.clear()

        games = self._filtered()
        cols = 5
        for i, g in enumerate(games):
            card = GameCard(g)
            card.clicked.connect(self.detail.show_game)
            self.grid_layout.addWidget(card, i // cols, i % cols)
            self.cards[g.slug] = card

        installed = sum(1 for g in self.library.all_games() if g.is_installed)
        running = len(self.runner.running_slugs())
        self.status.showMessage(
            f"{len(games)} jeux  ·  {installed} installés  ·  {running} en cours")

        loader = CoverThread([g.cover for g in games if g.cover])
        loader.ready.connect(self._on_cover)
        loader.start()
        self.workers.append(loader)

    def _on_cover(self, url: str, pix: QPixmap):
        for c in self.cards.values():
            if c.game.cover == url:
                c.set_cover(pix)

    def _refresh_live(self):
        for c in self.cards.values():
            c.refresh()
        if self.detail.current:
            self.detail.refresh()

    def _install(self, game: Game):
        if game.state.status in (Status.DOWNLOADING.value,
                                 Status.EXTRACTING.value):
            return
        reply = QMessageBox.question(
            self, "Installer",
            f"Installer « {game.title} » ?\n"
            f"Taille: {game.size or '?'}\n"
            f"Dossier: {Path(self.cfg.games_dir) / game.slug}",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No)
        if reply != QMessageBox.StandardButton.Yes:
            return

        worker = InstallWorker(self.cfg, self.store, game)
        worker.progress.connect(self._on_progress)
        worker.log.connect(lambda m: print(m, file=sys.stderr))
        worker.done.connect(self._on_install_done)
        worker.start()
        self.workers.append(worker)

        self.pbar.setVisible(True)
        self.pbar.setValue(0)
        self.status.showMessage(f"Installation de {game.title}…")

    def _on_progress(self, slug, phase, done, total, speed):
        if total:
            self.pbar.setValue(int(done * 100 / total))
        if phase == "extract":
            self.status.showMessage(f"Extraction… {done}%")
        else:
            self.status.showMessage(
                f"{slug} — {phase}: {_fmt_bytes(done)} / {_fmt_bytes(total)} "
                f"({_fmt_bytes(int(speed))}/s)")

    def _on_install_done(self, ok, msg):
        self.pbar.setVisible(False)
        self._refresh()
        if self.detail.current:
            self.detail.show_game(self.detail.current)
        self.status.showMessage(("✓ " if ok else "✗ ") + msg)
        if not ok:
            QMessageBox.warning(self, "Installation", msg)

    def _play(self, game: Game):
        if not game.state.executable_path:
            QMessageBox.warning(
                self, "Lancement",
                "Aucun exe — clique « Exe… » pour en choisir un.")
            return
        exe = Path(game.state.executable_path)
        if not exe.exists():
            # retry discovery
            if game.state.install_path:
                new_exe = find_exe(Path(game.state.install_path), game.title)
                if new_exe:
                    exe = new_exe
                    self.store.update(game.slug, executable_path=str(exe))
                else:
                    QMessageBox.warning(self, "Lancement", "exe introuvable.")
                    return
        rg = self.runner.launch(
            game.slug, exe,
            on_exit=lambda s, rc: self._on_game_exit(s, rc))
        if not rg:
            QMessageBox.critical(self, "Lancement", "échec subprocess")
            return
        self.status.showMessage(f"▶ {exe.name} (pid {rg.pid})")
        self._refresh_live()

    def _on_game_exit(self, slug: str, rc: int):
        # signal fires from runner thread — schedule UI update
        # (simple: rely on 2s QTimer to refresh; just log here)
        print(f"[game] {slug} exited rc={rc}", file=sys.stderr)

    def _stop(self, game: Game):
        self.runner.kill(game.slug)
        self.status.showMessage(f"Arrêt de {game.title}")

    def _uninstall(self, game: Game):
        reply = QMessageBox.question(
            self, "Désinstaller",
            f"Supprimer définitivement « {game.title} » ?\n"
            f"Dossier: {game.state.install_path or '?'}",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No)
        if reply != QMessageBox.StandardButton.Yes:
            return
        self.library.uninstall(game.slug)
        self._refresh()
        self.detail.refresh()

    def _open_folder(self, game: Game):
        path = game.state.install_path or (
            Path(self.cfg.games_dir) / game.slug)
        if not Path(path).exists():
            return
        if os.name == "nt":
            os.startfile(str(path))
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(path)])
        else:
            subprocess.Popen(["xdg-open", str(path)])

    def _set_exe(self, game: Game):
        start = game.state.install_path or self.cfg.games_dir
        path, _ = QFileDialog.getOpenFileName(
            self, "Choisir l'exécutable", start, "Executables (*.exe)")
        if path:
            self.store.update(game.slug, executable_path=path)
            self.detail.refresh()


def run_ui():
    app = QApplication([])
    app.setStyleSheet("""
        QMainWindow, QWidget { background: #161616; color: #ddd; }
        QLineEdit, QComboBox {
            background: #252525; color: #eee; border: 1px solid #333;
            border-radius: 4px; padding: 6px; font-size: 13px;
        }
        QPushButton {
            background: #2a2a2a; color: #eee; border: 1px solid #444;
            border-radius: 4px; padding: 6px 14px; font-size: 12px;
        }
        QPushButton:hover { background: #333; }
        QPushButton:disabled { color: #555; background: #1e1e1e; }
        QScrollArea { background: #161616; border: none; }
        QStatusBar { background: #101010; color: #aaa; }
        QProgressBar {
            background: #222; border: 1px solid #333; border-radius: 3px;
            text-align: center; color: #eee;
        }
        QProgressBar::chunk { background: #4a7; border-radius: 2px; }
    """)
    win = MainWindow()
    win.show()
    app.exec()
