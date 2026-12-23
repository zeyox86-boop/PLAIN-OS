#!/usr/bin/env python3
"""PLAIN-OS catalog scraper v2 - concurrent, resumable, progress-aware.

Emits machine readable lines on stdout for the Electron launcher:
    PROGRESS <done>/<total>
    WROTE <path>
    DONE <count>
"""

import argparse
import json
import os
import random
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup

try:
    import lxml  # noqa: F401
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
ANKER_TLDS = ["https://ankergames.net", "https://ankergames.com", "https://ankergames.to"]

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
    def __init__(self, limiter, timeout=28.0, retries=3, log=None):
        self.limiter = limiter
        self.timeout = timeout
        self.retries = retries
        self.log = log or (lambda *a: None)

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


def probe_anker(f, log, forced=""):
    if forced:
        base = forced.rstrip("/")
        log("ANKER_TLD " + base + " forced")
        return base
    best = None
    for base in ANKER_TLDS:
        r = f.get(base + "/")
        if not r:
            continue
        html = r.text or ""
        low = html.lower()
        if "anker" not in low:
            continue
        score = 0
        if "download" in low:
            score += 1
        if "game" in low:
            score += 1
        soup = BeautifulSoup(html, PARSER)
        if soup.select("h2 a, h3 a"):
            score += 2
        if best is None or score > best[0]:
            best = (score, base)
        if score >= 3:
            break
    if best:
        log("ANKER_TLD " + best[1])
        return best[1]
    return None


def _parse_listing(html, base, netloc):
    soup = BeautifulSoup(html, PARSER)
    out = []
    anchors = soup.select("h2 a, h3 a, h1 a")
    if not anchors:
        anchors = soup.select("article a, .entry-title a, .post-title a, .game-title a, .card a")
    if not anchors:
        anchors = [x for x in soup.find_all("a", href=True) if len(x.get_text(" ", strip=True)) > 6]
    for a in anchors:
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
        if len(a.get_text(" ", strip=True)) < 4:
            continue
        out.append(href)
    return out


def sitemap_links(base, f, log):
    out = []
    seen = set()
    for name in ("sitemap_index.xml", "sitemap.xml", "wp-sitemap.xml", "sitemap-index.xml"):
        r = f.get(base + "/" + name)
        if not r:
            continue
        locs = re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", r.text or "")
        if not locs:
            continue
        for loc in locs:
            loc = (loc.strip() or "").replace("&amp;", "&")
            if loc.endswith(".xml"):
                r2 = f.get(loc)
                if r2:
                    for x in re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", r2.text or ""):
                        x = x.strip().replace("&amp;", "&")
                        if x.endswith(".xml"):
                            continue
                        if SKIP_PATH.search(x) or x in seen:
                            continue
                        seen.add(x)
                        out.append(x)
            else:
                if SKIP_PATH.search(loc) or loc in seen:
                    continue
                seen.add(loc)
                out.append(loc)
        if out:
            log("SITEMAP %s %d" % (base, len(out)))
            break
    return out


def discover_links(base, f, pages, log):
    netloc = urlparse(base).netloc.replace("www.", "")
    found = []
    seen = set()
    page = 1
    empty_streak = 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        while page <= pages and empty_streak < 4:
            batch = []
            for p in range(page, min(page + 4, pages + 1)):
                u = base + "/" if p == 1 else "%s/page/%d/" % (base, p)
                batch.append(pool.submit(f.get, u))
            new = 0
            for fut in batch:
                try:
                    r = fut.result()
                except Exception:
                    r = None
                if not r:
                    continue
                for l in _parse_listing(r.text, base, netloc):
                    if l in seen:
                        continue
                    seen.add(l)
                    found.append(l)
                    new += 1
            if new == 0:
                empty_streak += 1
            else:
                empty_streak = 0
            page += 4
            if len(found) >= 3200:
                break
    if not found:
        found = sitemap_links(base, f, log)
    log("DISCOVER %s %d" % (base, len(found)))
    return found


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


def parse_game_html(html, url, source):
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

    parts_ = urlparse(url).path.strip("/").split("/")
    slug = parts_[-1] if parts_ else ""
    slug = re.sub(r"[^a-z0-9\-]+", "-", slug.lower()).strip("-")
    if not slug:
        slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    slug = slug[:60] or "game"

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


def main():
    ap = argparse.ArgumentParser(description="PLAIN-OS catalog scraper v2")
    ap.add_argument("--pages", type=int, default=400)
    ap.add_argument("--max-games", type=int, default=2800)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--rate", type=float, default=12.0)
    ap.add_argument("--timeout", type=float, default=28.0)
    ap.add_argument("--out", default="catalog/catalog.json")
    ap.add_argument("--sources", default="steamrip,ankergames")
    ap.add_argument("--resume", action="store_true")
    ap.add_argument("--anker-tld", default="")
    args = ap.parse_args()

    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = args.out if os.path.isabs(args.out) else os.path.join(root, args.out)
    d = os.path.dirname(out)
    if d and not os.path.isdir(d):
        os.makedirs(d, exist_ok=True)

    def log(*a):
        print(*a, flush=True)

    limiter = RateLimiter(args.rate)
    f = Fetcher(limiter, args.timeout, 3, None)

    existing = []
    known_urls = set()
    if args.resume and os.path.exists(out):
        try:
            with open(out, encoding="utf-8") as fh:
                data = json.load(fh)
            existing = data.get("games") or []
            known_urls = set(g.get("url", "") for g in existing)
            log("RESUME %d jeux" % len(existing))
        except Exception as e:
            log("WARN resume: %s" % e)
            existing = []
            known_urls = set()

    wanted = [s.strip().lower() for s in args.sources.split(",") if s.strip()]
    bases = {}
    if "steamrip" in wanted:
        bases["steamrip"] = STEAMRIP
    if "ankergames" in wanted:
        tld = probe_anker(f, log, args.anker_tld)
        if tld:
            bases["ankergames"] = tld

    candidates = []
    for src in wanted:
        base = bases.get(src)
        if not base:
            continue
        for l in discover_links(base, f, args.pages, log):
            if l in known_urls:
                continue
            candidates.append((src, l))

    budget = max(0, args.max_games - len(existing))
    todo = candidates[:budget]
    total = len(existing) + len(todo)
    if total < 1:
        total = 1
    log("PROGRESS %d/%d" % (len(existing), total))

    games = list(existing)
    used_slugs = set(g.get("slug", "") for g in games)
    lock = threading.Lock()
    pending_save = [0]

    def save_now():
        with lock:
            snapshot = list(games)
        payload = {
            "scraped_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
            "count": len(snapshot),
            "games": snapshot,
        }
        tmp = out + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=2)
        os.replace(tmp, out)
        log("WROTE " + out)

    def work(item):
        src, url = item
        r = f.get(url)
        if not r:
            return None
        try:
            return parse_game_html(r.text, url, src)
        except Exception:
            return None

    done = len(existing)
    if todo:
        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            futs = [pool.submit(work, it) for it in todo]
            for fut in as_completed(futs):
                done += 1
                try:
                    g = fut.result()
                except Exception:
                    g = None
                if g:
                    with lock:
                        slug = g["slug"]
                        if slug in used_slugs:
                            base_slug = slug
                            short = (g["source"] or "src")[:3]
                            n = 2
                            slug = "%s-%s" % (base_slug, short)
                            while slug in used_slugs:
                                slug = "%s-%s-%d" % (base_slug, short, n)
                                n += 1
                            g["slug"] = slug
                        used_slugs.add(slug)
                        games.append(g)
                        pending_save[0] += 1
                        if pending_save[0] >= 25:
                            pending_save[0] = 0
                            need_save = True
                        else:
                            need_save = False
                    if need_save:
                        save_now()
                if done % 5 == 0 or done >= total:
                    log("PROGRESS %d/%d" % (done, total))

    save_now()
    log("PROGRESS %d/%d" % (len(games), total))
    log("DONE %d" % len(games))


if __name__ == "__main__":
    main()
