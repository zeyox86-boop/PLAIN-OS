"""Download manager — Hydra-inspired backend chain.

Strategy per URL:
    1. Host-specific resolver → direct URL
    2. aria2c (if installed) → multi-connection, resumable, progress
    3. yt-dlp → hosts that expose streams
    4. HTTP with Range resume → fallback
    5. Browser open → last resort (mega / 1fichier captcha)
"""
import os
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import Callable, Optional
from urllib.parse import urlparse

import requests
from bs4 import BeautifulSoup

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
      "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36")


def which_aria2c() -> Optional[str]:
    return shutil.which("aria2c")


def which_ytdlp() -> Optional[str]:
    return shutil.which("yt-dlp")


def detect_host(url: str) -> str:
    host = urlparse(url).netloc.lower()
    for h in ("pixeldrain", "gofile", "mediafire", "mega", "krakenfiles",
              "workupload", "akirabox", "datanodes", "fileditch",
              "bulkydrive", "1fichier", "dropbox", "send.now",
              "filespayout", "bowfile", "uploadhaven", "hexupload",
              "fikper", "gdrive"):
        if h in host:
            return h
    return "unknown"


def _parse_size(s: str) -> int:
    m = re.match(r"([\d.]+)\s*([KMG]?i?B)", s)
    if not m:
        return 0
    return int(float(m.group(1)) * {
        "B": 1, "KiB": 1024, "MiB": 1024**2, "GiB": 1024**3,
        "KB": 1000, "MB": 10**6, "GB": 10**9,
    }.get(m.group(2), 1))


class DownloadManager:
    def __init__(self):
        self.sess = requests.Session()
        self.sess.headers.update({"User-Agent": UA})
        self.aria2c = which_aria2c()
        self.ytdlp_bin = which_ytdlp()

    def download(self, url: str, dest_dir: Path, basename: str,
                 on_progress: Optional[Callable[[int, int, float], None]] = None,
                 cancel_check: Optional[Callable[[], bool]] = None,
                 ) -> Optional[Path]:
        """Download one URL into dest_dir. Returns final Path or None."""
        dest_dir = Path(dest_dir)
        dest_dir.mkdir(parents=True, exist_ok=True)

        host = detect_host(url)
        direct = None
        try:
            direct = self._resolve(host, url)
        except Exception:
            pass

        # 1. aria2c — fastest, resumable
        if self.aria2c and (direct or self._looks_direct(url)):
            p = self._via_aria2c(direct or url, dest_dir / basename,
                                 on_progress, cancel_check)
            if p:
                return p

        # 2. yt-dlp
        if self.ytdlp_bin:
            p = self._via_ytdlp(url, dest_dir, basename,
                                on_progress, cancel_check)
            if p:
                return p

        # 3. Direct HTTP w/ Range resume
        if direct or self._looks_direct(url):
            p = self._via_http(direct or url, dest_dir / basename,
                               on_progress, cancel_check)
            if p:
                return p

        # 4. Browser fallback
        try:
            import webbrowser
            webbrowser.open(url)
        except Exception:
            pass
        return None

    def _looks_direct(self, url: str) -> bool:
        p = urlparse(url).path.lower()
        return any(p.endswith(e) for e in
                   (".zip", ".rar", ".7z", ".tar", ".gz", ".iso", ".exe", ".bin"))

    def _resolve(self, host: str, url: str) -> Optional[str]:
        if host == "pixeldrain":
            m = re.search(r"pixeldrain\.com/[ul]/([A-Za-z0-9]+)", url)
            return (f"https://pixeldrain.com/api/file/{m.group(1)}?download"
                    if m else None)
        if host == "gofile":
            acc = self.sess.post("https://api.gofile.io/accounts").json()
            token = acc["data"]["token"]
            m = re.search(r"gofile\.io/d/([A-Za-z0-9]+)", url)
            if not m:
                return None
            r = self.sess.get(
                f"https://api.gofile.io/contents/{m.group(1)}",
                headers={"Authorization": f"Bearer {token}"},
                params={"wt": "4fd6sg89d7s6"}).json()
            if r.get("status") != "ok":
                return None
            for c in (r["data"].get("children") or {}).values():
                if c.get("type") == "file":
                    return c.get("link")
        if host == "mediafire":
            html = self.sess.get(url, timeout=20).text
            m = re.search(
                r'href="(https://download[^"]+\.mediafire\.com[^"]+)"', html)
            return m.group(1) if m else None
        if host == "dropbox":
            return url.replace("?dl=0", "?dl=1").replace("&dl=0", "&dl=1")
        if host in ("krakenfiles", "workupload", "akirabox", "datanodes"):
            html = self.sess.get(url, timeout=20).text
            soup = BeautifulSoup(html, "lxml")
            for sel in ("a#download", "a.download", "a.download-button",
                        'a[href*="/download/"]', 'a[href*="dl."]'):
                a = soup.select_one(sel)
                if a and a.get("href"):
                    href = a["href"]
                    if href.startswith("http"):
                        return href
                    if href.startswith("/"):
                        return f"https://{urlparse(url).netloc}{href}"
        return None

    def _via_aria2c(self, url, target: Path, on_progress, cancel_check):
        try:
            cmd = [
                self.aria2c, "-x", "8", "-s", "8", "-k", "1M",
                "--console-log-level=error",
                "--summary-interval=1",
                "--continue=true",
                "--auto-file-renaming=false",
                "--allow-overwrite=true",
                "--file-allocation=none",
                "--max-tries=5", "--retry-wait=3",
                "--dir", str(target.parent),
                "--out", target.name,
                url,
            ]
            proc = subprocess.Popen(
                cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, bufsize=1, encoding="utf-8", errors="ignore")
            prog_re = re.compile(
                r"\[#\w+\s+([\d.]+[KMG]?i?B)/([\d.]+[KMG]?i?B)\((\d+)%\)")
            spd_re = re.compile(r"DL:([\d.]+[KMG]?i?B)")

            for line in proc.stdout:
                if cancel_check and cancel_check():
                    proc.terminate()
                    return None
                m = prog_re.search(line)
                if m and on_progress:
                    done = _parse_size(m.group(1))
                    total = _parse_size(m.group(2))
                    sm = spd_re.search(line)
                    speed = _parse_size(sm.group(1)) if sm else 0
                    on_progress(done, total, speed)
            rc = proc.wait()
            return target if (rc == 0 and target.exists()) else None
        except Exception:
            return None

    def _via_ytdlp(self, url, dest_dir: Path, basename: str,
                   on_progress, cancel_check):
        try:
            import yt_dlp
        except ImportError:
            return None
        opts = {
            "outtmpl": str(Path(dest_dir) / f"{basename}.%(ext)s"),
            "quiet": True, "no_warnings": True, "noprogress": True,
        }

        def hook(d):
            if cancel_check and cancel_check():
                raise Exception("cancelled")
            if d.get("status") == "downloading" and on_progress:
                done = d.get("downloaded_bytes", 0)
                total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                speed = d.get("speed") or 0
                on_progress(done, total, speed)

        opts["progress_hooks"] = [hook]
        try:
            with yt_dlp.YoutubeDL(opts) as y:
                info = y.extract_info(url, download=True)
                if not info:
                    return None
                f = Path(y.prepare_filename(info))
                return f if f.exists() else None
        except Exception:
            return None

    def _via_http(self, url, target: Path, on_progress, cancel_check):
        try:
            existing = target.stat().st_size if target.exists() else 0
            headers = {"User-Agent": UA}
            if existing > 0:
                headers["Range"] = f"bytes={existing}-"
            with self.sess.get(url, stream=True, headers=headers,
                               timeout=60) as r:
                if r.status_code == 416:
                    return target
                r.raise_for_status()
                clen = int(r.headers.get("Content-Length", 0))
                if existing > 0 and r.status_code == 200:
                    existing = 0
                total = existing + clen
                mode = "ab" if existing > 0 else "wb"
                downloaded = existing
                start = time.time()
                last_t = start
                with open(target, mode) as f:
                    for chunk in r.iter_content(1024 * 256):
                        if cancel_check and cancel_check():
                            return None
                        if not chunk:
                            continue
                        f.write(chunk)
                        downloaded += len(chunk)
                        now = time.time()
                        if now - last_t >= 0.5 and on_progress:
                            speed = (downloaded - existing) / max(now - start, 0.01)
                            on_progress(downloaded, total, speed)
                            last_t = now
                if on_progress:
                    on_progress(downloaded, total or downloaded, 0)
                return target
        except Exception:
            return None
