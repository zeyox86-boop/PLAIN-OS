import json, os, re, time, urllib.request, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CAT = os.path.join(ROOT, "catalog", "catalog.json")
CACHE = os.path.join(ROOT, "catalog", "freetogame_meta.json")
LIST = "https://www.freetogame.com/api/games?platform=pc"
DETAIL = "https://www.freetogame.com/api/game?id={}"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PLAIN-CONSOLE/1.0"

def log(*a):
    print(*a, flush=True)

def get_json(url, timeout=15):
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        log("  (skip %s)" % e.code)
        return None
    except Exception as e:
        log("  (skip %s)" % e)
        return None

def slugify(s):
    s = re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-")
    return s or "game"

def reqs(d):
    m = d.get("minimum_system_requirements") or {}
    g = lambda k: (m.get(k) or "").strip()
    return {
        "minimum": {"os": g("os"), "cpu": g("processor"), "ram": g("memory"), "gpu": g("graphics"), "storage": g("storage"), "directx": ""},
        "recommended": {"os": "", "cpu": "", "ram": "", "gpu": "", "storage": "", "directx": ""},
    }

def build(d, it):
    title = (d.get("title") or it.get("title") or "").strip()
    shots = d.get("screenshots") or []
    if isinstance(shots, str):
        shots = [shots]
    genre = d.get("genre") or it.get("genre") or ""
    return {
        "title": title,
        "slug": slugify(title),
        "url": d.get("freetogame_profile_url") or it.get("freetogame_profile_url") or "",
        "source": "freetogame",
        "cover": d.get("thumbnail") or it.get("thumbnail") or "",
        "screenshots": shots,
        "trailer": "",
        "description": (d.get("description") or d.get("short_description") or it.get("short_description") or "").strip(),
        "details": {
            "developer": d.get("developer") or it.get("developer") or "",
            "publisher": d.get("publisher") or it.get("publisher") or "",
            "release_date": d.get("release_date") or it.get("release_date") or "",
            "genres": [genre] if genre else [],
            "platform": d.get("platform") or it.get("platform") or "PC (Windows)",
            "language": "",
            "version": "",
            "drm": "free-to-play",
        },
        "requirements": reqs(d),
        "size": "",
        "sizes": [],
        "downloads": [{"host": "freetogame", "url": d.get("game_url") or it.get("game_url") or "", "label": "FreeToGame"}],
        "f2p": True,
    }

def main():
    log("GET liste freetogame ...")
    lst = get_json(LIST) or []
    lst = [x for x in lst if isinstance(x, dict) and x.get("id")]
    log("liste:", len(lst), "jeux PC")
    if not lst:
        log("ECHEC liste"); return

    cache = {}
    if os.path.exists(CACHE):
        try:
            cache = json.load(open(CACHE, encoding="utf-8"))
        except Exception:
            cache = {}
    log("cache detail:", len(cache))

    games = []
    nfail = 0
    for i, it in enumerate(lst, 1):
        k = str(it["id"])
        d = cache.get(k)
        if d is None:
            d = get_json(DETAIL.format(it["id"])) or {"__fail": 1}
            if d.get("__fail"):
                nfail += 1
            cache[k] = d
            time.sleep(0.12)
        g = build(d, it)
        games.append(g)
        if i % 25 == 0 or i == len(lst):
            json.dump(cache, open(CACHE, "w", encoding="utf-8"), ensure_ascii=False)
            log("  [%d/%d] %s | shots=%d" % (i, len(lst), g["title"][:38], len(g["screenshots"])))

    json.dump(cache, open(CACHE, "w", encoding="utf-8"), ensure_ascii=False)

    cat = {"scraped_at": "", "count": 0, "games": []}
    if os.path.exists(CAT):
        try:
            cat = json.load(open(CAT, encoding="utf-8"))
        except Exception:
            pass
    old = [g for g in cat.get("games", []) if g.get("source") != "freetogame"]
    seen = set(g.get("slug") for g in old)
    added = 0
    for g in games:
        s = g["slug"]
        if s in seen:
            g["slug"] = s + "-ftg"
            if g["slug"] in seen:
                continue
        seen.add(g["slug"])
        old.append(g)
        added += 1

    cat["games"] = old
    cat["count"] = len(old)
    cat["ftg_updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    cat["scraped_at"] = cat.get("scraped_at") or cat["ftg_updated_at"]
    json.dump(cat, open(CAT, "w", encoding="utf-8"), ensure_ascii=False)

    appdata = os.path.join(os.environ.get("APPDATA", ""), "PLAIN-CONSOLE", "catalog.json")
    try:
        os.makedirs(os.path.dirname(appdata), exist_ok=True)
        json.dump(cat, open(appdata, "w", encoding="utf-8"), ensure_ascii=False)
    except Exception as e:
        log("  (appdata skip)", e)

    withshots = sum(1 for g in games if g["screenshots"])
    log("DONE freetogame: %d ajoutes | fiches sans detail: %d | avec captures: %d | total catalogue: %d" % (added, nfail, withshots, cat["count"]))

if __name__ == "__main__":
    main()