#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""build_catalog.py - catalogue AnkerGames (metadata + download_id).
Pas de Turnstile : une seule requete GET par jeu."""
import os, sys, re, json, time, random, argparse
from urllib.parse import urlparse
import requests
from bs4 import BeautifulSoup

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
URLS_FILE = "catalog/anker_urls.txt"
META_FILE = "catalog/anker_meta.json"
OUT_CATALOG = "catalog/catalog.json"
APPDATA_CATALOG = os.path.join(os.environ.get("APPDATA", ""), "PLAIN-CONSOLE", "catalog.json")
GTA_RE = re.compile(r"\b(gta|grand[-\s]?theft[-\s]?auto)\b", re.I)

S = requests.Session()
S.headers.update({
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Upgrade-Insecure-Requests": "1",
})

def log(*a): print(*a, flush=True)

def get(url, delay=3.0, tries=6):
    time.sleep(delay + random.uniform(0, delay * 0.35))
    backoff = 60
    for _ in range(tries):
        try:
            r = S.get(url, timeout=30)
        except Exception as e:
            log(f"  EXC {e}"); time.sleep(12); continue
        if r.status_code == 200:
            return r
        if r.status_code in (429, 403, 503):
            ra = r.headers.get("Retry-After")
            w = int(ra) if (ra and ra.isdigit()) else backoff
            w = min(w, 300) + random.randint(2, 6)
            log(f"  [{r.status_code}] attente {w}s")
            time.sleep(w)
            backoff = min(int(backoff * 1.5), 240)
            continue
        time.sleep(5)
    return None

def parse_game(url, html):
    slug = urlparse(url).path.rstrip("/").rsplit("/", 1)[-1]
    soup = BeautifulSoup(html, "lxml")
    title = (soup.find("h1").get_text(strip=True) if soup.find("h1") else "")
    if not title:
        t = soup.find("title")
        if t: title = re.split(r"\s[-\u2013\u2014|]\s", t.get_text(strip=True))[0]
    if not title: return None

    lj = {}
    for s in soup.find_all("script", attrs={"type": "application/ld+json"}):
        try:
            d = json.loads(s.string or "")
            for it in (d if isinstance(d, list) else [d]):
                if isinstance(it, dict) and it.get("@type") == "VideoGame":
                    lj = it; break
        except Exception:
            continue

    cover = ""
    im = lj.get("image")
    if isinstance(im, list): cover = im[0] if im else ""
    elif isinstance(im, str): cover = im
    if not cover:
        og = soup.find("meta", attrs={"property": "og:image"})
        if og: cover = og.get("content", "")

    shots = lj.get("screenshot") or []
    if isinstance(shots, str): shots = [shots]

    desc = lj.get("description") or ""
    if not desc:
        md = soup.find("meta", attrs={"name": "description"})
        if md: desc = md.get("content", "")

    genres = lj.get("genre") or []
    if isinstance(genres, str): genres = [genres]

    req_min = {}
    raw = lj.get("softwareRequirements") or ""
    if isinstance(raw, list): raw = "\n".join(str(x) for x in raw)
    for ln in str(raw).splitlines():
        m = re.match(r"^\s*(OS|Processor|Memory|Graphics|Storage|DirectX|Network)\s*:\s*(.+)$", ln.strip(), re.I)
        if not m: continue
        k = m.group(1).lower(); v = m.group(2).strip()
        if k == "os": req_min["os"] = v
        elif k == "processor": req_min["cpu"] = v
        elif k == "memory": req_min["ram"] = v
        elif k == "graphics": req_min["gpu"] = v
        elif k == "storage": req_min["storage"] = v
        elif k == "directx": req_min["directx"] = v
    for k, tgt in (("processorRequirements","cpu"),("memoryRequirements","ram"),("storageRequirements","storage")):
        if lj.get(k) and tgt not in req_min:
            req_min[tgt] = lj[k]

    dl_ids = list(dict.fromkeys(int(x) for x in re.findall(r"generateDownloadUrl\((\d+)\)", html)))

    size = lj.get("fileSize") or ""
    sizes = [size] if size else []

    return {
        "id": slug,
        "title": title[:200],
        "slug": slug,
        "url": url,
        "source": "ankergames",
        "cover": cover,
        "screenshots": shots[:8],
        "trailer": None,
        "description": desc[:2000],
        "details": {
            "developer": "",
            "publisher": "AnkerGames",
            "release_date": lj.get("datePublished") or "",
            "genres": genres[:10],
            "platform": lj.get("gamePlatform") or lj.get("operatingSystem") or "PC",
            "language": "Multi",
            "version": lj.get("softwareVersion") or "",
            "drm": "",
        },
        "requirements": {"minimum": req_min, "recommended": {}},
        "size": size,
        "sizes": sizes,
        "downloads": [
            {"host": "ankergames", "url": f"ankergames://download/{did}",
             "label": "AnkerGames", "download_id": did}
            for did in dl_ids
        ],
    }

def load_urls():
    urls = []
    if os.path.exists(URLS_FILE):
        with open(URLS_FILE, encoding="utf-8") as f:
            for l in f:
                l = l.strip()
                if l.startswith("http") and "/game/" in l:
                    urls.append(l.split("?")[0])
    urls = sorted(set(urls))
    urls.sort(key=lambda u: (0 if GTA_RE.search(u) else 1, u))
    return urls

def load_meta():
    if os.path.exists(META_FILE):
        try: return json.load(open(META_FILE, encoding="utf-8"))
        except Exception: return {}
    return {}

def save_meta(m):
    os.makedirs(os.path.dirname(META_FILE), exist_ok=True)
    with open(META_FILE, "w", encoding="utf-8", newline="\n") as f:
        json.dump(m, f, ensure_ascii=False, separators=(",", ":"))

def write_catalog(games):
    os.makedirs(os.path.dirname(OUT_CATALOG), exist_ok=True)
    def key(g):
        blob = (g.get("title") or "") + " " + (g.get("slug") or "")
        return (0 if GTA_RE.search(blob) else 1, (g.get("title") or "").lower())
    games = sorted(games, key=key)
    out = {"scraped_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
           "count": len(games), "games": games}
    for p in (OUT_CATALOG, APPDATA_CATALOG):
        try:
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "w", encoding="utf-8", newline="\n") as f:
                json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
        except Exception:
            pass
    return len(games)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--delay", type=float, default=3.0)
    ap.add_argument("--only-gta", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    urls = load_urls()
    if args.only_gta:
        urls = [u for u in urls if GTA_RE.search(u)]
    if args.limit: urls = urls[:args.limit]
    log(f"URLs: {len(urls)} (GTA: {sum(1 for u in urls if GTA_RE.search(u))})")

    meta = load_meta()
    todo = [u for u in urls if u not in meta]
    log(f"deja fait: {len(meta)} | a faire: {len(todo)}")

    t0 = time.time()
    for i, u in enumerate(todo, 1):
        r = get(u, delay=args.delay)
        if not r:
            log(f"  [{i}/{len(todo)}] SKIP {u}"); continue
        g = parse_game(u, r.text)
        if g:
            meta[u] = g
            log(f"  [{i}/{len(todo)}] OK {g['title'][:55]}  dl={len(g['downloads'])}")
        else:
            log(f"  [{i}/{len(todo)}] FAIL {u}")
        if i % 25 == 0:
            save_meta(meta)
            n = write_catalog(list(meta.values()))
            el = time.time() - t0
            rate = i / el if el > 0 else 0
            eta = (len(todo) - i) / rate if rate > 0 else 0
            log(f"WROTE {n} jeux | {rate:.2f}/s | ETA {int(eta/60)} min")

    save_meta(meta)
    n = write_catalog(list(meta.values()))
    log(f"DONE {n} jeux")

if __name__ == "__main__":
    main()