import os

ROOT = os.path.dirname(os.path.abspath(__file__))
SDIR = os.path.join(ROOT, "scripts")
os.makedirs(SDIR, exist_ok=True)


def write(name, data):
    p = os.path.join(SDIR, name)
    with open(p, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(data)
    print("wrote", p)


REQ = r'''requests>=2.31
beautifulsoup4>=4.12
lxml>=5.0
'''

SCRAPER = r'''#!/usr/bin/env python3
# PLAIN-OS catalog scraper - SteamRIP + AnkerGames
# python scripts/scrape_catalog.py [--pages 8] [--max-games 200] [--mirror-covers]

import argparse
import json
import os
import random
import re
import sys
import time
from datetime import datetime, timezone
from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup

try:
    import lxml  # noqa
    PARSER = "lxml"
except Exception:
    PARSER = "html.parser"

UA = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
]

STEAMRIP = "https://steamrip.com"
ANKER_TLDS = ["https://ankergames.com", "https://ankergames.net", "https://ankergames.to"]

HOSTS = [
    ("pixeldrain", "pixeldrain."),
    ("gofile", "gofile.io"),
    ("1fichier", "1fichier."),
    ("mega", "mega.nz"),
    ("mediafire", "mediafire."),
    ("krakenfiles", "krakenfiles."),
    ("workupload", "workupload."),
    ("rapidgator", "rapidgator."),
    ("ddownload", "ddownload."),
    ("dropbox", "dropbox."),
    ("send", "send.now"),
    ("bowfile", "bowfile."),
    ("uploadhaven", "uploadhaven."),
    ("hexupload", "hexupload."),
    ("fikper", "fikper."),
    ("datanodes", "datanodes."),
    ("akirabox", "akirabox."),
    ("fileditch", "fileditch."),
]

IMG_RE = re.compile(r"\.(jpe?g|png|webp|gif)(\?|$)", re.I)
SKIP_PATH = re.compile(r"/(category|tag|page|author|feed|wp-content|wp-json|wp-admin)/", re.I)


class Fetcher:
    def __init__(self, delay=1.5, jitter=0.7, timeout=25, retries=3, log=None):
        self.session = requests.Session()
        self.delay = delay
        self.jitter = jitter
        self.timeout = timeout
        self.retries = retries
        self.log = log or (lambda *a: None)
        self.last = 0.0

    def wait(self):
        gap = self.delay + random.uniform(0, self.jitter)
        dt = time.time() - self.last
        if dt < gap:
            time.sleep(gap - dt)

    def get(self, url):
        for attempt in range(1, self.retries + 1):
            self.wait()
            headers = {
                "User-Agent": random.choice(UA),
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "en-US,en;q=0.9",
            }
            try:
                r = self.session.get(url, headers=headers, timeout=self.timeout, allow_redirects=True)
            except Exception as e:
                self.log("     ! net %s" % str(e)[:80])
                time.sleep(2 * attempt)
                self.last = time.time()
                continue
            self.last = time.time()
            if r.status_code in (429, 500, 502, 503, 504):
                self.log("     ! HTTP %s %s" % (r.status_code, url))
                time.sleep(3 * attempt)
                continue
            if r.status_code != 200:
                return None
            low = (r.text or "").lower()
            if "just a moment" in low or "cf-browser-verification" in low:
                self.log("     ! anti-bot %s" % url)
                time.sleep(3.0)
                continue
            return r
        return None

    def get_bytes(self, url):
        try:
            headers = {"User-Agent": random.choice(UA), "Referer": url}
            return self.session.get(url, headers=headers, timeout=self.timeout)
        except Exception:
            return None


def probe_anker(f, log):
    for base in ANKER_TLDS:
        r = f.get(base + "/")
        if r and "anker" in r.text.lower():
            log("   AnkerGames TLD -> %s" % base)
            return base
    return None


def sitemap_discover(base, f, log):
    names = ["sitemap_index.xml", "sitemap.xml", "wp-sitemap.xml"]
    for name in names:
        r = f.get(base + "/" + name)
        if not r:
            continue
        locs = re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", r.text)
        if not locs:
            continue
        out = []
        for loc in locs:
            if loc.endswith(".xml"):
                r2 = f.get(loc)
                if r2:
                    out.extend(x for x in re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", r2.text) if not x.endswith(".xml"))
            else:
                out.append(loc)
        out = [u for u in out if not SKIP_PATH.search(u)]
        if out:
            log("   sitemap %s -> %d urls" % (name, len(out)))
            return out
    return []


def discover(base, f, pages, log):
    links = []
    seen = set()
    netloc = urlparse(base).netloc.replace("www.", "")
    for page in range(1, max(1, pages) + 1):
        url = base + "/" if page == 1 else "%s/page/%d/" % (base, page)
        r = f.get(url)
        if not r:
            break
        soup = BeautifulSoup(r.text, PARSER)
        found = []
        for a in soup.select("h2 a, h3 a, h1 a"):
            href = (a.get("href") or "").strip()
            if not href or href.startswith("#"):
                continue
            href = urljoin(base, href)
            if urlparse(href).netloc.replace("www.", "") != netloc:
                continue
            if SKIP_PATH.search(href):
                continue
            if href.rstrip("/") == base.rstrip("/"):
                continue
            if href in seen:
                continue
            if len(a.get_text(" ", strip=True)) < 4:
                continue
            seen.add(href)
            found.append(href)
        log("   page %d -> %d links" % (page, len(found)))
        links.extend(found)
        if not found:
            break
    if not links:
        links = sitemap_discover(base, f, log)
    return links


def parse_req(text, kind):
    out = {"os": "", "cpu": "", "ram": "", "gpu": "", "storage": "", "directx": ""}
    if kind == "minimum":
        m = re.search(r"(?:Minimum|Minimale?)[^\n]*\n?([\s\S]{0,700})", text, re.I)
    else:
        m = re.search(r"(?:Recommended|Recommand[ée]e?)[^\n]*\n?([\s\S]{0,700})", text, re.I)
    if not m:
        return out
    block = m.group(1)
    pats = (
        ("os", r"(?:OS|Operating System)\s*[:\s]\s*([^\n]{2,120})"),
        ("cpu", r"(?:Processor|CPU)\s*[:\s]\s*([^\n]{2,120})"),
        ("ram", r"(?:Memory|RAM)\s*[:\s]\s*([^\n]{2,120})"),
        ("gpu", r"(?:Graphics|GPU|Video Card)\s*[:\s]\s*([^\n]{2,120})"),
        ("storage", r"(?:Storage|Hard Drive|Hard Disk|Disk Space)\s*[:\s]\s*([^\n]{2,120})"),
        ("directx", r"(?:DirectX)\s*[:\s]\s*([^\n]{2,120})"),
    )
    for key, pat in pats:
        mm = re.search(pat, block, re.I)
        if mm:
            out[key] = mm.group(1).strip()[:120]
    return out


def parse_downloads(soup):
    out = []
    seen = set()
    for a in soup.find_all("a", href=True):
        href = (a.get("href") or "").strip()
        if not href or href.startswith(("#", "javascript:", "mailto:")):
            continue
        low = href.lower()
        host = ""
        for name, needle in HOSTS:
            if needle in low:
                host = name
                break
        if not host or href in seen:
            continue
        seen.add(href)
        label = re.sub(r"\s+", " ", a.get_text(" ", strip=True))[:80] or host
        out.append({"host": host, "url": href, "label": label})
    return out


def parse_game(url, source, f, log):
    r = f.get(url)
    if not r:
        return None
    soup = BeautifulSoup(r.text, PARSER)

    title = ""
    h1 = soup.find("h1")
    if h1:
        title = h1.get_text(" ", strip=True)
    if not title:
        og = soup.find("meta", property="og:title")
        if og:
            title = (og.get("content") or "").strip()
    if not title:
        t = soup.find("title")
        if t:
            title = re.split(r"[|\u2013\-]", t.get_text(strip=True))[0].strip()
    if not title:
        return None
    title = re.sub(r"\s+", " ", title)[:160]

    cover = ""
    og = soup.find("meta", property="og:image")
    if og and og.get("content"):
        cover = urljoin(url, og["content"].strip())
    if not cover:
        for img in soup.find_all("img"):
            src = img.get("src") or img.get("data-src") or ""
            if src and IMG_RE.search(src) and "logo" not in src.lower():
                cover = urljoin(url, src)
                break
    if not cover:
        return None

    desc = ""
    md = soup.find("meta", attrs={"name": "description"})
    if md and md.get("content"):
        desc = md["content"].strip()
    if len(desc) < 60:
        parts = []
        scope = soup.select_one("article") or soup.select_one(".entry-content") or soup
        for p in scope.find_all("p"):
            t = p.get_text(" ", strip=True)
            if len(t) < 40:
                continue
            if re.search(r"(download|click here|link below|password|extract|part \d)", t, re.I):
                continue
            parts.append(t)
            if sum(len(x) for x in parts) > 300:
                break
        if parts:
            desc = " ".join(parts)
    if not desc:
        return None
    desc = re.sub(r"\s+", " ", desc)[:1500]

    shots = []
    for img in soup.find_all("img"):
        src = img.get("src") or img.get("data-src") or ""
        if not src or not IMG_RE.search(src):
            continue
        u = urljoin(url, src)
        if u == cover or u in shots:
            continue
        if any(b in u.lower() for b in ("logo", "avatar", "icon", "banner-ad")):
            continue
        shots.append(u)
        if len(shots) >= 8:
            break

    trailer = ""
    for fr in soup.find_all("iframe"):
        s = fr.get("src") or fr.get("data-src") or ""
        if re.search(r"(youtube\.com|youtu\.be|vimeo\.com)", s, re.I):
            if s.startswith("//"):
                s = "https:" + s
            trailer = urljoin(url, s)
            break

    text = soup.get_text("\n", strip=True)

    size = ""
    m = re.search(r"(?:File size|Size|Taille)\s*[:\-]?\s*([0-9]+(?:[.,][0-9]+)?\s*(?:GB|MB))", text, re.I)
    if m:
        size = re.sub(r"\s+", " ", m.group(1)).strip()

    details = {
        "developer": "", "publisher": "", "release_date": "",
        "genres": [], "platform": "PC", "language": "", "version": "", "drm": "Pre-installed",
    }
    for key, pat in (
        ("developer", r"Developer\s*[:\-]\s*([^\n]{2,80})"),
        ("publisher", r"Publisher\s*[:\-]\s*([^\n]{2,80})"),
        ("release_date", r"Release Date\s*[:\-]\s*([^\n]{2,50})"),
        ("language", r"(?:Language|Languages)\s*[:\-]\s*([^\n]{2,80})"),
        ("version", r"(?:Version|Build)\s*[:\-]\s*([^\n]{1,50})"),
    ):
        mm = re.search(pat, text, re.I)
        if mm:
            details[key] = mm.group(1).strip()[:120]
    mm = re.search(r"Genre[s]?\s*[:\-]\s*([^\n]{2,120})", text, re.I)
    if mm:
        details["genres"] = [g.strip() for g in re.split(r"[,/|]", mm.group(1)) if g.strip()][:6]

    req = {"minimum": parse_req(text, "minimum"), "recommended": parse_req(text, "recommended")}
    downloads = parse_downloads(soup)

    slug = ""
    parts = urlparse(url).path.strip("/").split("/")
    if parts:
        slug = parts[-1]
    slug = re.sub(r"[^a-z0-9\-]+", "-", slug.lower()).strip("-")
    if not slug:
        slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    slug = slug[:60]

    return {
        "title": title,
        "slug": slug,
        "url": url,
        "source": source,
        "cover": cover,
        "screenshots": shots,
        "trailer": trailer,
        "description": desc,
        "details": details,
        "requirements": req,
        "size": size,
        "sizes": [size] if size else [],
        "downloads": downloads,
    }


def mirror_cover(game, root, f):
    d = os.path.join(root, "catalog", "covers")
    os.makedirs(d, exist_ok=True)
    u = game["cover"]
    ext = ".jpg"
    if ".png" in u.lower():
        ext = ".png"
    elif ".webp" in u.lower():
        ext = ".webp"
    rel = "covers/" + game["slug"] + ext
    path = os.path.join(d, game["slug"] + ext)
    if os.path.exists(path) and os.path.getsize(path) > 2000:
        return rel
    r = f.get_bytes(u)
    if not r or not r.content or "image" not in r.headers.get("Content-Type", ""):
        return ""
    with open(path, "wb") as fh:
        fh.write(r.content)
    return rel


def main():
    ap = argparse.ArgumentParser(description="PLAIN-OS catalog scraper")
    ap.add_argument("--pages", type=int, default=8)
    ap.add_argument("--max-games", type=int, default=200)
    ap.add_argument("--delay", type=float, default=1.5)
    ap.add_argument("--jitter", type=float, default=0.7)
    ap.add_argument("--timeout", type=float, default=25.0)
    ap.add_argument("--out", default="catalog/catalog.json")
    ap.add_argument("--report", default="catalog/scrape_report.json")
    ap.add_argument("--readme", default="README.md")
    ap.add_argument("--sources", default="steamrip,ankergames")
    ap.add_argument("--mirror-covers", action="store_true")
    ap.add_argument("--log", default="")
    args = ap.parse_args()

    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

    def abspath(p):
        return p if os.path.isabs(p) else os.path.join(root, p)

    log_fh = open(args.log, "a", encoding="utf-8") if args.log else None

    def log(msg):
        print(msg, flush=True)
        if log_fh:
            log_fh.write(str(msg) + "\n")
            log_fh.flush()

    t0 = time.time()
    f = Fetcher(args.delay, args.jitter, args.timeout, 3, log)
    wanted = [s.strip().lower() for s in args.sources.split(",") if s.strip()]

    bases = {}
    if "steamrip" in wanted:
        bases["steamrip"] = STEAMRIP
    if "ankergames" in wanted:
        tld = probe_anker(f, log)
        if tld:
            bases["ankergames"] = tld
        else:
            log("!! AnkerGames unreachable, skipping")

    games = []
    used = set()
    stats_all = {}
    failures = []
    no_dl = 0
    dl_budget = max(1, int(args.max_games * 0.1))

    for src in wanted:
        base = bases.get(src)
        if not base:
            continue
        log("== source %s (%s)" % (src, base))
        links = discover(base, f, args.pages, log)
        log("   %d candidate pages" % len(links))
        st = {"base": base, "links": len(links), "kept": 0, "skipped": 0}
        for i, link in enumerate(links, 1):
            if len(games) >= args.max_games:
                break
            log("   [%d/%d] %s" % (i, len(links), link))
            try:
                g = parse_game(link, src, f, log)
            except Exception as e:
                log("     ! parse error: %s" % str(e)[:120])
                g = None
            if not g:
                st["skipped"] += 1
                failures.append(link)
                continue
            slug = g["slug"]
            if slug in used:
                cand = slug + "-" + src[:3]
                n = 2
                while cand in used:
                    cand = "%s-%s-%d" % (slug, src[:3], n)
                    n += 1
                slug = cand
                g["slug"] = slug
            if not g["downloads"]:
                if no_dl >= dl_budget:
                    log("     skip (no download links)")
                    st["skipped"] += 1
                    continue
                no_dl += 1
            used.add(slug)
            if args.mirror_covers:
                local = mirror_cover(g, root, f)
                if local:
                    g["cover_local"] = local
            games.append(g)
            st["kept"] += 1
            log("     OK  %s  (%d dl, %d shots, %s)" % (
                g["title"][:48], len(g["downloads"]), len(g["screenshots"]), g["size"] or "size?"))
        stats_all[src] = st

    games.sort(key=lambda x: (x["source"], x["title"].lower()))
    scraped_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    catalog = {"scraped_at": scraped_at, "count": len(games), "games": games}

    out = abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(catalog, fh, ensure_ascii=False, indent=2)
    log("wrote %s  (%d games)" % (out, len(games)))

    rep = {
        "scraped_at": scraped_at,
        "count": len(games),
        "sources": stats_all,
        "anker_tld": bases.get("ankergames", ""),
        "failures": failures[:200],
        "elapsed_s": round(time.time() - t0, 1),
    }
    rp = abspath(args.report)
    os.makedirs(os.path.dirname(rp), exist_ok=True)
    with open(rp, "w", encoding="utf-8") as fh:
        json.dump(rep, fh, ensure_ascii=False, indent=2)

    rd = abspath(args.readme)
    tld = bases.get("ankergames", "")
    if tld and os.path.exists(rd):
        txt = open(rd, encoding="utf-8").read()
        block = "<!-- ANKER_TLD:START -->\n" + tld + "\n<!-- ANKER_TLD:END -->"
        if "<!-- ANKER_TLD:START -->" in txt:
            txt = re.sub(r"<!-- ANKER_TLD:START -->.*?<!-- ANKER_TLD:END -->", block, txt, flags=re.S)
        else:
            txt = txt.rstrip() + "\n\n" + block + "\n"
        open(rd, "w", encoding="utf-8").write(txt)

    if log_fh:
        log_fh.close()
    print("DONE")


if __name__ == "__main__":
    main()
'''

INSTALL = r'''#!/usr/bin/env python3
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
'''

write("requirements.txt", REQ)
write("scrape_catalog.py", SCRAPER)
write("install_catalog.py", INSTALL)
print("done")