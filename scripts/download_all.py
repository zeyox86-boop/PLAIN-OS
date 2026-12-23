#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# download_all.py - scrape TOUT AnkerGames dans catalog/catalog.json
# GTA en priorite (scraping + tri final). Reprise auto. Flush toutes les 50 pages.
import os, sys, re, json, time, threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from urllib.parse import urlparse, urljoin
import requests
from bs4 import BeautifulSoup

BASE = os.environ.get("ANKER_BASE", "https://ankergames.net")
OUT = os.path.join("catalog", "catalog.json")
DONE_FILE = os.path.join("catalog", "anker_done.json")
APPDATA_OUT = os.path.join(os.environ.get("APPDATA", ""), "PLAIN-CONSOLE", "catalog.json")

WORKERS = int(os.environ.get("WORKERS", "10"))
TIMEOUT = 15

GTA_RE = re.compile(r"\b(gta|grand[-\s]?theft[-\s]?auto)\b", re.I)
NON_GAME_RE = re.compile(
    r"/(tag|category|categories|author|authors|page|sitemap|feed|wp-|login|"
    r"register|account|cart|checkout|contact|about|dmca|privacy|policy|terms|"
    r"search|recherche|genre|platform|android|ios|movie|music|wp-content|"
    r"wp-includes)/",
    re.I,
)
DOWNLOAD_HOSTS = (
    "pixeldrain.", "gofile.io", "1fichier.", "mega.nz", "mediafire.",
    "krakenfiles.", "workupload.", "rapidgator.", "ddownload.",
    "dropbox.", "send.now", "bowfile.", "uploadhaven.", "hexupload.",
    "fikper.", "datanodes.", "akirabox.", "fileditch.",
)
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")

_local = threading.local()
def S():
    s = getattr(_local, "s", None)
    if s is None:
        s = requests.Session()
        s.headers.update({"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"})
        _local.s = s
    return s

def is_dl(u):
    ul = u.lower()
    return any(h in ul for h in DOWNLOAD_HOSTS)

def discover():
    urls, seen, queue = set(), set(), [
        f"{BASE}/sitemap_index.xml", f"{BASE}/sitemap.xml",
        f"{BASE}/wp-sitemap.xml", f"{BASE}/sitemap-index.xml",
    ]
    while queue:
        sm = queue.pop()
        if sm in seen:
            continue
        seen.add(sm)
        try:
            r = S().get(sm, timeout=TIMEOUT)
            if r.status_code != 200:
                continue
            for loc in re.findall(r"<loc>\s*(.+?)\s*</loc>", r.text):
                if loc.endswith(".xml"):
                    queue.append(loc)
                    continue
                p = urlparse(loc).path.rstrip("/")
                if p and not NON_GAME_RE.search(p):
                    urls.add(loc.split("?")[0])
        except Exception:
            pass
    return sorted(urls)

def prio(u):
    return 0 if GTA_RE.search(u) else 1

def slug_of(u):
    p = urlparse(u).path.rstrip("/")
    return p.rsplit("/", 1)[-1] if p else u

def scrape_one(url):
    try:
        r = S().get(url, timeout=TIMEOUT)
        if r.status_code != 200:
            return None
    except Exception:
        return None
    try:
        soup = BeautifulSoup(r.text, "lxml")
    except Exception:
        return None

    title = ""
    h1 = soup.find("h1")
    if h1:
        title = h1.get_text(strip=True)
    if not title:
        t = soup.find("title")
        if t:
            title = re.split(r"\s[-\u2013\u2014|]\s", t.get_text(strip=True))[0]
    if not title:
        return None

    cover = ""
    og = soup.find("meta", attrs={"property": "og:image"})
    if og and og.get("content"):
        cover = og["content"]
    if not cover:
        img = soup.select_one("article img, .entry-content img, .post-thumbnail img, main img")
        if img and img.get("src"):
            cover = urljoin(url, img["src"])

    desc = ""
    md = soup.find("meta", attrs={"name": "description"})
    if md and md.get("content"):
        desc = md["content"]
    if not desc:
        art = soup.select_one(".entry-content, article")
        if art:
            desc = art.get_text(" ", strip=True)[:2000]

    downloads, seen_dl = [], set()
    for a in soup.find_all("a", href=True):
        href = a["href"]
        if href in seen_dl or not is_dl(href):
            continue
        seen_dl.add(href)
        host = urlparse(href).netloc.replace("www.", "")
        label = (a.get_text(strip=True) or host)[:80]
        downloads.append({"host": host, "url": href, "label": label})
    if not downloads:
        return None

    sizes = []
    for m in re.finditer(r"\b(\d+(?:[.,]\d+)?\s*(?:GB|MB|Go|Mo))\b", r.text, re.I):
        s = m.group(1).strip()
        if s.upper() not in [x.upper() for x in sizes]:
            sizes.append(s)
        if len(sizes) >= 5:
            break

    genres = []
    for a in soup.select('a[href*="/genre/"], a[href*="/category/"]'):
        g = a.get_text(strip=True)
        if g and len(g) < 30 and g not in genres:
            genres.append(g)
        if len(genres) >= 6:
            break

    shots = []
    for img in soup.select("article img, .entry-content img, .gallery img"):
        src = img.get("src") or img.get("data-src")
        if src and src.startswith("http") and src != cover and src not in shots:
            shots.append(src)
        if len(shots) >= 6:
            break

    slug = slug_of(url)
    return {
        "id": slug, "title": title[:200], "slug": slug, "url": url,
        "source": "ankergames", "cover": cover, "screenshots": shots,
        "trailer": None, "description": desc[:2000],
        "details": {"developer": "", "publisher": "", "release_date": "",
                    "genres": genres, "platform": "PC", "language": "Multi",
                    "version": "", "drm": ""},
        "requirements": {"minimum": {}, "recommended": {}},
        "size": sizes[0] if sizes else "",
        "sizes": sizes, "downloads": downloads[:20],
    }

def load_done():
    if os.path.exists(DONE_FILE):
        try:
            return set(json.load(open(DONE_FILE, encoding="utf-8")))
        except Exception:
            pass
    return set()

def save_done(done):
    os.makedirs(os.path.dirname(DONE_FILE), exist_ok=True)
    with open(DONE_FILE, "w", encoding="utf-8") as f:
        json.dump(sorted(done), f)

def write_catalog(games):
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    def key(g):
        blob = (g.get("title") or "") + " " + (g.get("slug") or "")
        return (0 if GTA_RE.search(blob) else 1, (g.get("title") or "").lower())
    games_sorted = sorted(games, key=key)
    out = {"scraped_at": datetime.now(timezone.utc).isoformat(),
           "count": len(games_sorted), "games": games_sorted}
    for path in (OUT, APPDATA_OUT):
        if not path:
            continue
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
        except Exception:
            pass
    return len(games_sorted)

def main():
    if "--census" in sys.argv[1:]:
        urls = discover()
        gta = sum(1 for u in urls if prio(u) == 0)
        print(f"CENSUS {len(urls)} (dont {gta} GTA)")
        return 0

    urls = discover()
    if not urls:
        print("ERREUR: 0 URL trouvee (sitemap inaccessible?)")
        return 1
    urls = sorted(urls, key=lambda u: (prio(u), u))
    gta_urls = [u for u in urls if prio(u) == 0]
    print(f"Total: {len(urls)} pages | GTA: {len(gta_urls)} -> {[slug_of(u) for u in gta_urls[:8]]}")

    done = load_done()
    todo = [u for u in urls if u not in done]
    print(f"deja fait: {len(done)} | a faire: {len(todo)}")

    games_by_url = {}
    if os.path.exists(OUT):
        try:
            old = json.load(open(OUT, encoding="utf-8"))
            for g in old.get("games", []):
                if g.get("url"):
                    games_by_url[g["url"]] = g
        except Exception:
            pass

    lock = threading.Lock()
    state = {"done": len(done), "total": len(urls)}
    last = {"t": 0.0}

    def flush():
        n = write_catalog(list(games_by_url.values()))
        save_done(done)
        last["t"] = time.time()
        print(f"WROTE {OUT} ({n} jeux)")

    def work(u):
        g = scrape_one(u)
        with lock:
            if g:
                games_by_url[u] = g
            done.add(u)
            state["done"] += 1
            if GTA_RE.search(u):
                print(f"PROGRESS {state['done']}/{state['total']}  [GTA] {slug_of(u)}")
            elif state["done"] % 25 == 0:
                print(f"PROGRESS {state['done']}/{state['total']}")
            if state["done"] % 50 == 0 or state["done"] == state["total"]:
                flush()
        return u

    try:
        with ThreadPoolExecutor(max_workers=WORKERS) as ex:
            for _ in as_completed([ex.submit(work, u) for u in todo]):
                pass
    except KeyboardInterrupt:
        print("\nCtrl+C - flush et arret.")
    finally:
        with lock:
            n = write_catalog(list(games_by_url.values()))
            save_done(done)
            print(f"WROTE {OUT} ({n} jeux)")
            print(f"DONE {n}")
    return 0

if __name__ == "__main__":
    sys.exit(main() or 0)