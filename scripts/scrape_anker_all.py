#!/usr/bin/env python3
"""Scrape ALL games from https://ankergames.net -> PLAIN-OS catalog.

Discovery : sitemap_index.xml (recursive) -> game URLs  (fallback: /page/N/ pagination)
Merge     : keeps existing SteamRIP entries, dedupes by url
Output    : catalog/catalog.json  +  %APPDATA%/PLAIN-CONSOLE/catalog.json
Marker    : %APPDATA%/PLAIN-CONSOLE/.catalog_done

stdout protocol for the launcher:
    PROGRESS <done>/<total>
    WROTE <path>
    DONE <count>
"""
import argparse
import json
import os
import random
import re
import shutil
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup

try:
    import lxml  # noqa
    PARSER = "lxml"
except Exception:
    PARSER = "html.parser"

BASE = "https://ankergames.net"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CATALOG = os.path.join(ROOT, "catalog", "catalog.json")
URLS_TXT = os.path.join(ROOT, "catalog", "anker_urls.txt")
DONE_JSON = os.path.join(ROOT, "catalog", "anker_done.json")
APPDATA = os.environ.get("APPDATA") or os.path.expanduser("~")
APP_DIR = os.path.join(APPDATA, "PLAIN-CONSOLE")
APP_CATALOG = os.path.join(APP_DIR, "catalog.json")
APP_MARKER = os.path.join(APP_DIR, ".catalog_done")

UA = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
]

HOSTS = [
    ("pixeldrain", "pixeldrain."), ("gofile", "gofile.io"), ("1fichier", "1fichier."),
    ("mega", "mega.nz"), ("mediafire", "mediafire."), ("krakenfiles", "krakenfiles."),
    ("workupload", "workupload."), ("rapidgator", "rapidgator."), ("ddownload", "ddownload."),
    ("dropbox", "dropbox."), ("send", "send.now"), ("bowfile", "bowfile."),
    ("uploadhaven", "uploadhaven."), ("hexupload", "hexupload."), ("fikper", "fikper."),
    ("datanodes", "datanodes."), ("akirabox", "akirabox."), ("fileditch", "fileditch."),
]

IMG_RE = re.compile(r"\.(jpe?g|png|webp|gif)(\?|$)", re.I)
LOC_RE = re.compile(r"<loc>\s*([^<\s]+)\s*</loc>", re.I)
NON_GAME = re.compile(
    r"/(category|tag|page|author|feed|wp-content|wp-json|wp-admin|"
    r"genre|genres|developer|developers|publisher|publishers|"
    r"platform|platforms|request|dmca|contact|about|privacy|terms|"
    r"disclaimer|faq|search|login|register|how-to|instructions|"
    r"favorites|bookmark|reviews?|news|blog)(/|$)",
    re.I,
)
STOP_SLUGS = {"games", "game", "pc-games", "free-games", "all-games", "download-games",
              "home", "shop", "store", "index"}


def log(*a):
    print(*a, flush=True)


_thread_local = threading.local()


def _session():
    s = getattr(_thread_local, "s", None)
    if s is None:
        s = requests.Session()
        _thread_local.s = s
    return s


class RateLimiter(object):
    def __init__(self, rate):
        self.rate = max(0.5, float(rate))
        self.tokens = self.rate
        self.updated = time.time()
        self.blocked_until = 0.0
        self.lock = threading.Lock()

    def acquire(self):
        while True:
            with self.lock:
                now = time.time()
                if now < self.blocked_until:
                    wait = self.blocked_until - now
                else:
                    self.tokens = min(self.rate, self.tokens + (now - self.updated) * self.rate)
                    self.updated = now
                    if self.tokens >= 1.0:
                        self.tokens -= 1.0
                        return
                    wait = (1.0 - self.tokens) / self.rate
            time.sleep(min(max(wait, 0.01), 0.5))

    def block(self, seconds):
        with self.lock:
            self.blocked_until = max(self.blocked_until, time.time() + seconds)


class Fetcher(object):
    def __init__(self, limiter, timeout=28.0, retries=3):
        self.limiter = limiter
        self.timeout = timeout
        self.retries = retries

    def get(self, url):
        for attempt in range(1, self.retries + 1):
            self.limiter.acquire()
            headers = {
                "User-Agent": random.choice(UA),
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "en-US,en;q=0.9",
            }
            try:
                r = _session().get(url, headers=headers, timeout=self.timeout, allow_redirects=True)
            except Exception:
                time.sleep(1.2 * attempt)
                continue
            if r.status_code in (429, 500, 502, 503, 504):
                self.limiter.block(3.0 * attempt)
                time.sleep(1.5 * attempt)
                continue
            if r.status_code != 200:
                return None
            low = (r.text or "").lower()
            if "just a moment" in low or "cf-browser-verification" in low:
                self.limiter.block(4.0 * attempt)
                time.sleep(2.0 * attempt)
                continue
            return r
        return None


def _get_text(url):
    try:
        r = _session().get(url, headers={"User-Agent": random.choice(UA)}, timeout=30)
        if r.status_code == 200:
            return r.text
    except Exception:
        pass
    return ""


def _collect_sitemaps():
    urls = []
    for name in ("/sitemap_index.xml", "/sitemap.xml", "/wp-sitemap.xml", "/sitemap-index.xml"):
        txt = _get_text(BASE + name)
        if txt and "<loc>" in txt:
            children = [u.replace("&amp;", "&") for u in LOC_RE.findall(txt)]
            log("SITEMAP index %s -> %d children" % (BASE + name, len(children)))
            for c in children:
                if c.endswith(".xml") or c.endswith(".xml.gz"):
                    sub = _get_text(c)
                    got = [u.replace("&amp;", "&") for u in LOC_RE.findall(sub)]
                    if got:
                        log("  %-62s %5d" % (c[-62:], len(got)))
                    urls.extend(got)
                else:
                    urls.append(c)
            return urls
    return urls


def _paginate(max_pages=2000):
    out, seen = [], set()
    empty, page = 0, 1
    while page <= max_pages and empty < 8:
        u = BASE + "/" if page == 1 else "%s/page/%d/" % (BASE, page)
        txt = _get_text(u)
        if not txt:
            empty += 1
            page += 1
            continue
        soup = BeautifulSoup(txt, PARSER)
        anchors = soup.select("h2 a, h3 a")
        if not anchors:
            anchors = [a for a in soup.find_all("a", href=True) if len(a.get_text(" ", strip=True)) > 6]
        got = 0
        for a in anchors:
            href = (a.get("href") or "").strip()
            if not href:
                continue
            href = urljoin(BASE, href)
            p = urlparse(href)
            if p.netloc.replace("www.", "") != "ankergames.net":
                continue
            if href in seen:
                continue
            seen.add(href)
            out.append(href)
            got += 1
        empty = empty + 1 if got == 0 else 0
        page += 1
    log("PAGINATE %d" % len(out))
    return out


def discover(force=False):
    raw = []
    if not force and os.path.exists(URLS_TXT):
        try:
            with open(URLS_TXT, encoding="utf-8") as fh:
                raw = [l.strip() for l in fh if l.strip()]
        except Exception:
            raw = []
    if len(raw) < 50:
        fetched = _collect_sitemaps()
        if len(fetched) > len(raw):
            raw = fetched
        if len(raw) < 50:
            paged = _paginate()
            if len(paged) > len(raw):
                raw = paged
        if len(raw) >= 50:
            try:
                os.makedirs(os.path.dirname(URLS_TXT), exist_ok=True)
                with open(URLS_TXT, "w", encoding="utf-8") as fh:
                    fh.write("\n".join(raw))
                log("URLS cached %d -> %s" % (len(raw), URLS_TXT))
            except Exception as e:
                log("WARN cache: %s" % e)
    else:
        log("URLS cached %d" % len(raw))

    seen, games = set(), []
    for u in raw:
        p = urlparse(u)
        if p.netloc.replace("www.", "") != "ankergames.net":
            continue
        path = p.path or "/"
        if NON_GAME.search(path):
            continue
        segs = [s for s in path.strip("/").split("/") if s]
        if not segs:
            continue
        if segs[-1].lower() in STOP_SLUGS:
            continue
        if u in seen:
            continue
        seen.add(u)
        games.append(u)
    log("DISCOVER games %d" % len(games))
    return games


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
    out, seen = [], set()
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


def parse_game_html(html, url):
    soup = BeautifulSoup(html, PARSER)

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

    segs = [s for s in urlparse(url).path.strip("/").split("/") if s]
    slug = segs[-1] if segs else ""
    slug = re.sub(r"[^a-z0-9\-]+", "-", slug.lower()).strip("-")[:60] or "game"

    return {
        "title": title,
        "slug": slug,
        "url": url,
        "source": "ankergames",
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


def load_existing():
    if not os.path.exists(CATALOG):
        return []
    try:
        with open(CATALOG, encoding="utf-8") as fh:
            d = json.load(fh)
        return d.get("games") or []
    except Exception as e:
        log("WARN catalog unreadable: %s" % e)
        return []


def save_catalog(existing, new, out_path):
    seen_slug = set(g.get("slug", "") for g in existing)
    seen_url = set(g.get("url", "") for g in existing)
    merged = list(existing)
    for g in new:
        u = g.get("url", "")
        if u and u in seen_url:
            continue
        slug = g.get("slug") or "game"
        if slug in seen_slug:
            base = slug
            n = 2
            slug = base + "-ank"
            while slug in seen_slug:
                slug = "%s-ank-%d" % (base, n)
                n += 1
            g["slug"] = slug
        seen_slug.add(g.get("slug", ""))
        if u:
            seen_url.add(u)
        merged.append(g)
    merged.sort(key=lambda x: ((x.get("title") or "").lower(), x.get("source", "")))
    payload = {
        "scraped_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "count": len(merged),
        "games": merged,
    }
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    tmp = out_path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2)
    os.replace(tmp, out_path)
    return payload


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--rate", type=float, default=12.0)
    ap.add_argument("--census", action="store_true", help="discover only, print count and exit")
    ap.add_argument("--force-discover", action="store_true")
    args = ap.parse_args()

    urls = discover(args.force_discover)
    if args.census:
        log("CENSUS %d" % len(urls))
        return

    t0 = time.time()
    existing = load_existing()
    known_urls = set(g.get("url", "") for g in existing)
    todo = [u for u in urls if u not in known_urls]
    log("existing %d, todo %d" % (len(existing), len(todo)))
    total = len(existing) + len(todo) or 1
    log("PROGRESS %d/%d" % (len(existing), total))

    limiter = RateLimiter(args.rate)
    fetcher = Fetcher(limiter, 28.0, 3)

    lock = threading.Lock()
    new_games = []
    done_cnt = len(existing)
    last_save = [time.time()]

    def flush():
        with lock:
            snap = list(new_games)
        payload = save_catalog(existing, snap, CATALOG)
        try:
            os.makedirs(APP_DIR, exist_ok=True)
            shutil.copyfile(CATALOG, APP_CATALOG)
        except Exception as e:
            log("WARN copy: %s" % e)
        log("WROTE %s count=%d" % (CATALOG, payload["count"]))
        last_save[0] = time.time()
        return payload

    def work(url):
        r = fetcher.get(url)
        if not r:
            return None
        try:
            return parse_game_html(r.text, url)
        except Exception:
            return None

    if todo:
        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            futs = [pool.submit(work, u) for u in todo]
            for fut in as_completed(futs):
                done_cnt += 1
                try:
                    g = fut.result()
                except Exception:
                    g = None
                if g and g.get("downloads"):
                    with lock:
                        new_games.append(g)
                if time.time() - last_save[0] > 20:
                    flush()
                if done_cnt % 20 == 0 or done_cnt >= total:
                    log("PROGRESS %d/%d" % (done_cnt, total))

    payload = flush()
    try:
        os.makedirs(APP_DIR, exist_ok=True)
        shutil.copyfile(CATALOG, APP_CATALOG)
    except Exception as e:
        log("WARN copy: %s" % e)
    log("WROTE %s" % APP_CATALOG)
    log("PROGRESS %d/%d" % (payload["count"], payload["count"]))

    try:
        with open(DONE_JSON, "w", encoding="utf-8") as fh:
            json.dump({
                "complete": True,
                "count": payload["count"],
                "finished_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
                "elapsed_s": round(time.time() - t0, 1),
            }, fh, indent=2)
        with open(APP_MARKER, "w", encoding="utf-8") as fh:
            fh.write(datetime.now(timezone.utc).isoformat())
    except Exception as e:
        log("WARN marker: %s" % e)

    log("DONE %d" % payload["count"])


if __name__ == "__main__":
    main()