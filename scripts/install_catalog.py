#!/usr/bin/env python3
# Copy catalog/catalog.json -> %APPDATA%/PLAIN-CONSOLE/catalog.json
# If the catalog is missing, runs scripts/scrape_catalog.py first.

import json
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CATALOG = os.path.join(ROOT, "catalog", "catalog.json")
SCRAPER = os.path.join(ROOT, "scripts", "scrape_catalog.py")
APPDATA = os.environ.get("APPDATA") or os.path.expanduser("~")
DEST_DIR = os.path.join(APPDATA, "PLAIN-CONSOLE")
DEST = os.path.join(DEST_DIR, "catalog.json")


def main():
    if not os.path.exists(CATALOG):
        print("catalog/catalog.json missing -> running scraper...")
        subprocess.check_call([sys.executable, SCRAPER], cwd=ROOT)
    if not os.path.exists(CATALOG):
        print("ERROR: scraper did not produce", CATALOG)
        return 1
    os.makedirs(DEST_DIR, exist_ok=True)
    shutil.copyfile(CATALOG, DEST)
    src_covers = os.path.join(ROOT, "catalog", "covers")
    dst_covers = os.path.join(DEST_DIR, "covers")
    if os.path.isdir(src_covers):
        if os.path.isdir(dst_covers):
            shutil.rmtree(dst_covers)
        shutil.copytree(src_covers, dst_covers)
    with open(DEST, encoding="utf-8") as fh:
        data = json.load(fh)
    games = data.get("games", [])
    print("catalog -> %s" % DEST)
    print("%d games" % len(games))
    for g in games[:3]:
        print(" - %s | %s | %d downloads | %d screenshots | %s" % (
            g.get("title", "?"), g.get("source", "?"),
            len(g.get("downloads") or []), len(g.get("screenshots") or []),
            g.get("size", "")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
