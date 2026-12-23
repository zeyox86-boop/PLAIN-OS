#!/usr/bin/env python3
"""Unified CLI — scrape SteamRIP / AnkerGames to JSON + optional split-JSON + CSV."""
import argparse
import csv
import json
import os
import re
import sys
from datetime import datetime, timezone

from scraper.http import PoliteSession
from scraper import steamrip, ankergames

SOURCES = {"steamrip": steamrip, "ankergames": ankergames}


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-")


def main():
    ap = argparse.ArgumentParser(description="Scrape game catalogs to JSON.")
    ap.add_argument("source", choices=list(SOURCES))
    ap.add_argument("-o", "--output", default=None)
    ap.add_argument("-p", "--pages", type=int, default=3)
    ap.add_argument("--max-games", type=int, default=500)
    ap.add_argument("--base", default=None)
    ap.add_argument("--delay", type=float, default=1.5)
    ap.add_argument("--sitemap", action="store_true")
    ap.add_argument("--incremental", action="store_true")
    ap.add_argument("--split-dir", default=None,
                    help="also write one JSON per game into this dir (NinoGames-style)")
    ap.add_argument("--csv", default=None,
                    help="also write a flat CSV table to this path")
    args = ap.parse_args()

    mod = SOURCES[args.source]
    base = args.base or mod.BASE
    output = args.output or f"{args.source}.json"

    sess = PoliteSession(delay=args.delay)
    print(f"[+] scraping {args.source} @ {base}", file=sys.stderr)
    items = mod.scrape(sess, base, pages=args.pages,
                       max_games=args.max_games,
                       use_sitemap=args.sitemap)
    print(f"[+] collected {len(items)} games", file=sys.stderr)

    # ensure every game has a slug
    for g in items:
        if not g.get("slug"):
            g["slug"] = slugify(g.get("title") or "unknown")

    payload = {
        "source": args.source,
        "scraped_at": datetime.now(timezone.utc).isoformat(),
        "count": len(items),
        "games": items,
    }

    if args.incremental and os.path.exists(output):
        with open(output) as f:
            prev = json.load(f)
        seen = {g["url"] for g in prev.get("games", [])}
        merged = prev.get("games", []) + [g for g in items if g["url"] not in seen]
        payload["games"] = merged
        payload["count"] = len(merged)

    with open(output, "w") as f:
        json.dump(payload, f, indent=2, ensure_ascii=False)
    print(f"[+] wrote {output}", file=sys.stderr)

    if args.split_dir:
        os.makedirs(args.split_dir, exist_ok=True)
        for g in payload["games"]:
            p = os.path.join(args.split_dir, f"{g['slug']}.json")
            with open(p, "w") as f:
                json.dump(g, f, indent=2, ensure_ascii=False)
        print(f"[+] split {payload['count']} per-game JSONs into {args.split_dir}",
              file=sys.stderr)

    if args.csv:
        with open(args.csv, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["slug", "title", "developer", "publisher",
                        "release_date", "genres", "size", "platform",
                        "language", "url"])
            for g in payload["games"]:
                d = g.get("details") or {}
                w.writerow([
                    g.get("slug", ""),
                    g.get("title", ""),
                    d.get("developer", ""),
                    d.get("publisher", ""),
                    d.get("release_date", ""),
                    "|".join(d.get("genres") or []),
                    g.get("size", ""),
                    d.get("platform", ""),
                    d.get("language", ""),
                    g.get("url", ""),
                ])
        print(f"[+] wrote CSV {args.csv}", file=sys.stderr)


if __name__ == "__main__":
    main()
