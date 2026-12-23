#!/usr/bin/env python3
# language: Python 3.10+, file: scripts/install_catalog.py
# One-shot: scrape si nécessaire, copie catalog.json dans %APPDATA%\PLAIN-CONSOLE\
# Lancement: python scripts/install_catalog.py
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

REPO    = Path(__file__).resolve().parent.parent
CATALOG = REPO / "catalog" / "catalog.json"
SCRAPER = REPO / "scripts" / "scrape_catalog.py"


def main() -> int:
    # 1. scrape si le catalogue n'existe pas encore
    if not CATALOG.exists():
        if not SCRAPER.exists():
            print(f"scraper missing: {SCRAPER}", file=sys.stderr)
            return 1
        try:
            import requests   # noqa: F401
            import bs4        # noqa: F401
            import lxml       # noqa: F401
        except ImportError as e:
            print(f"pip install requests beautifulsoup4 lxml   ({e})", file=sys.stderr)
            return 2
        print("· catalog.json absent, scraping (patience ~5-10 min)...")
        rc = subprocess.call(
            [sys.executable, str(SCRAPER), "--pages", "8", "--max-games", "200"],
            cwd=str(REPO),
        )
        if rc != 0 or not CATALOG.exists():
            print("scraper n'a pas produit catalog.json", file=sys.stderr)
            return 1

    # 2. cible APPDATA (Windows) / XDG (linux/mac au cas où)
    if os.name == "nt":
        appdata = os.environ.get("APPDATA")
        if not appdata:
            print("APPDATA introuvable", file=sys.stderr)
            return 1
        target_dir = Path(appdata) / "PLAIN-CONSOLE"
    else:
        target_dir = Path.home() / ".config" / "PLAIN-CONSOLE"
    target_dir.mkdir(parents=True, exist_ok=True)
    target = target_dir / "catalog.json"
    shutil.copy2(CATALOG, target)

    # 3. compte final
    data = json.loads(target.read_text(encoding="utf-8"))
    print(f"✓ {target}")
    print(f"→ {data['count']} jeux installés dans le launcher")

    # 4. petit échantillon pour vérif visuelle
    for g in data["games"][:3]:
        print(f"   · {g['title']} — {g.get('size') or '?'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
