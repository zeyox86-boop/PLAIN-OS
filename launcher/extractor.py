"""Archive extraction with progress parsing (Hydra's 7z node pattern).

    7z -bsp1 outputs:  " 45% 12 - filename"
    unrar outputs percent fragments
    zip uses zipfile per-member
"""
import os
import re
import shutil
import subprocess
import zipfile
from pathlib import Path
from typing import Callable, Optional

ARCHIVE_EXT = {".zip", ".rar", ".7z", ".tar", ".gz", ".tgz", ".xz", ".bz2"}
PART_RE = re.compile(r"\.(?:7z\.\d{3}|part\d+\.rar|r\d{2})$", re.IGNORECASE)


def which_7z() -> Optional[str]:
    for n in ("7z", "7za", "7zr"):
        p = shutil.which(n)
        if p:
            return p
    for p in (r"C:\Program Files\7-Zip\7z.exe",
              r"C:\Program Files (x86)\7-Zip\7z.exe"):
        if os.path.exists(p):
            return p
    return None


def which_unrar() -> Optional[str]:
    for n in ("unrar", "unar"):
        p = shutil.which(n)
        if p:
            return p
    return None


def find_archives(folder: Path) -> list[Path]:
    """All archives in folder, multi-parts deduped by stem."""
    out, stems = [], set()
    for f in sorted(folder.rglob("*")):
        if not f.is_file():
            continue
        is_part = bool(PART_RE.search(f.name))
        if f.suffix.lower() in ARCHIVE_EXT or is_part:
            if is_part:
                stem = PART_RE.sub("", f.name)
                if stem in stems:
                    continue
                stems.add(stem)
            out.append(f)
    return out


def extract_all(parts_dir: Path, dest_dir: Path, password: str = "",
                on_progress: Optional[Callable[[int], None]] = None,
                cancel_check: Optional[Callable[[], bool]] = None) -> bool:
    """Extract all archives OR move pre-installed files."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    archives = find_archives(parts_dir)

    if not archives:
        # pre-installed — move everything
        files = [f for f in parts_dir.iterdir() if f.is_file()]
        if not files:
            return False
        for f in files:
            shutil.move(str(f), str(dest_dir / f.name))
        return True

    sz = which_7z()
    ur_bin = which_unrar()
    total = len(archives)
    for i, arch in enumerate(archives, 1):
        if cancel_check and cancel_check():
            return False
        ok = _extract_one(arch, dest_dir, password, sz, ur_bin,
                          on_progress, cancel_check)
        if not ok:
            return False
        try:
            arch.unlink()
        except Exception:
            pass
        if on_progress:
            on_progress(int(i * 100 / total))
    return True


def _extract_one(archive: Path, dest: Path, password: str,
                 sz: Optional[str], ur_bin: Optional[str],
                 on_progress, cancel_check) -> bool:
    ext = archive.suffix.lower()
    if ext == ".zip" and not password:
        try:
            with zipfile.ZipFile(archive) as z:
                members = z.infolist()
                for i, m in enumerate(members, 1):
                    if cancel_check and cancel_check():
                        return False
                    z.extract(m, dest)
                    if on_progress:
                        on_progress(int(i * 100 / len(members)))
            return True
        except Exception:
            pass
    if sz:
        return _run_7z(sz, archive, dest, password, on_progress, cancel_check)
    if ext == ".rar" and ur_bin:
        return _run_unrar(ur_bin, archive, dest, password,
                          on_progress, cancel_check)
    return False


def _run_7z(sz: str, archive: Path, dest: Path, password: str,
            on_progress, cancel_check) -> bool:
    cmd = [sz, "x", str(archive), f"-o{dest}", "-y", "-bsp1"]
    cmd.append(f"-p{password}" if password else "-p")
    try:
        proc = subprocess.Popen(
            cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            text=True, bufsize=1, encoding="utf-8", errors="ignore")
        pct = re.compile(r"^\s*(\d+)%")
        for line in proc.stdout:
            if cancel_check and cancel_check():
                proc.terminate()
                return False
            m = pct.match(line)
            if m and on_progress:
                on_progress(int(m.group(1)))
        return proc.wait() == 0
    except Exception:
        return False


def _run_unrar(ur: str, archive: Path, dest: Path, password: str,
               on_progress, cancel_check) -> bool:
    cmd = [ur, "x", "-o+"]
    if password:
        cmd.append(f"-p{password}")
    cmd.extend([str(archive), str(dest) + os.sep])
    try:
        proc = subprocess.Popen(
            cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            text=True, bufsize=1, encoding="utf-8", errors="ignore")
        pct = re.compile(r"(\d+)%")
        for line in proc.stdout:
            if cancel_check and cancel_check():
                proc.terminate()
                return False
            m = pct.search(line)
            if m and on_progress:
                on_progress(int(m.group(1)))
        return proc.wait() == 0
    except Exception:
        return False


def dir_size(path: Path) -> int:
    total = 0
    for p in path.rglob("*"):
        if p.is_file():
            try:
                total += p.stat().st_size
            except Exception:
                pass
    return total
