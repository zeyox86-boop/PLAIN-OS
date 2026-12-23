#!/usr/bin/env python3
# language: Python 3.10+, file: scripts/scrape_catalog.py
# Scrape SteamRIP + AnkerGames → catalog/catalog.json. Cover obligatoire, mirror local optionnel.
from __future__ import annotations

import argparse
import json
import logging
import random
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable
from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup, Tag
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

# ─── constants ────────────────────────────────────────────────────────────────

USER_AGENTS = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:123.0) Gecko/20100101 Firefox/123.0",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
]

DOWNLOAD_HOSTS = (
    "datanodes.", "gofile.io", "1fichier.", "mega.nz", "pixeldrain.",
    "mediafire.", "krakenfiles.", "workupload.", "akirabox.", "fileditch.",
    "dropbox.", "send.now", "bowfile.", "uploadhaven.", "hexupload.",
    "fikper.", "rapidgator.", "ddownload.",
)

SLUG_PATH_RE = re.compile(r"^/[a-z0-9][a-z0-9-]{2,}/?$")
BLOCKLIST = re.compile(
    r"/(about|contact|privacy|terms|dmca|request|how-to|search|login|"
    r"tag|category|author|page|wp-|feed)\b",
    re.IGNORECASE,
)

IMG_EXCLUDE = re.compile(r"(avatar|gravatar|logo|icon|sprite)", re.IGNORECASE)
IMG_EXT_RE = re.compile(r"\.(jpe?g|png|webp|gif)(?:\?|$)", re.IGNORECASE)
BOILERPLATE_PATTERNS = [
    re.compile(r"download\s+.+?\s+pc\s+game\s+free", re.IGNORECASE),
    re.compile(r"click\s+the\s+download\s+button", re.IGNORECASE),
    re.compile(r"how\s+to\s+install", re.IGNORECASE),
    re.compile(r"password\s*:", re.IGNORECASE),
    re.compile(r"^\s*download\s+now\s*$", re.IGNORECASE),
    re.compile(r"^\s*extract\s+the\s+archive\s*$", re.IGNORECASE),
    re.compile(r"this\s+is\s+the\s+original\s+installer", re.IGNORECASE),
]

DETAIL_KEYS = {
    "developer": "developer",
    "publisher": "publisher",
    "release date": "release_date",
    "release_date": "release_date",
    "released": "release_date",
    "genre": "genres",
    "genres": "genres",
    "platform": "platform",
    "language": "language",
    "languages": "language",
    "version": "version",
    "drm": "drm",
    "size": "size",
    "file size": "size",
}

REQ_KEYS = {
    "os": "os", "operating system": "os",
    "cpu": "cpu", "processor": "cpu",
    "memory": "ram", "ram": "ram",
    "graphics": "gpu", "gpu": "gpu", "video card": "gpu",
    "storage": "storage", "disk": "storage",
    "directx": "directx", "direct x": "directx",
}

SIZE_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*(GB|MB|TB|Go|Mo|Gb|Mb)", re.IGNORECASE)

ANKER_TLDS = (
    "https://ankergames.com",
    "https://ankergames.net",
    "https://ankergames.to",
)

SITEMAP_NAMES = ("sitemap_index.xml", "sitemap.xml", "wp-sitemap.xml")

# ─── http ─────────────────────────────────────────────────────────────────────

def build_session(retries: int = 3) -> requests.Session:
    s = requests.Session()
    r = Retry(
        total=retries,
        backoff_factor=1.5,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=frozenset({"GET"}),
    )
    s.mount("https://", HTTPAdapter(max_retries=r))
    s.mount("http://", HTTPAdapter(max_retries=r))
    s.headers["Accept"] = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    s.headers["Accept-Language"] = "en-US,en;q=0.9"
    return s


class Fetcher:
    def __init__(self, session: requests.Session, delay: float = 1.5,
                 jitter: float = 0.7, timeout: float = 25.0):
        self.s = session
        self.delay = delay
        self.jitter = jitter
        self.timeout = timeout
        self._last = 0.0

    def _pace(self):
        wait = self.delay + random.uniform(-self.jitter, self.jitter)
        gap = wait - (time.monotonic() - self._last)
        if gap > 0:
            time.sleep(gap)

    def get(self, url: str) -> str | None:
        self._pace()
        try:
            self.s.headers["User-Agent"] = random.choice(USER_AGENTS)
            r = self.s.get(url, timeout=self.timeout, allow_redirects=True)
        except requests.RequestException as e:
            logging.warning("fetch failed %s: %s", url, e)
            self._last = time.monotonic()
            return None
        self._last = time.monotonic()
        head = r.text[:4000].lower() if r.text else ""
        if r.status_code in (403, 503) and (
            "cloudflare" in head or "just a moment" in head or "checking your browser" in head
        ):
            logging.warning("anti-bot wall at %s — bumping delay to 3.0s", url)
            self.delay = 3.0
            self.jitter = 0.5
            return None
        if r.status_code != 200:
            return None
        return r.text

    def get_bytes(self, url: str) -> bytes | None:
        self._pace()
        try:
            self.s.headers["User-Agent"] = random.choice(USER_AGENTS)
            r = self.s.get(url, timeout=self.timeout, allow_redirects=True)
        except requests.RequestException as e:
            logging.warning("bytes fetch failed %s: %s", url, e)
            self._last = time.monotonic()
            return None
        self._last = time.monotonic()
        if r.status_code != 200:
            return None
        return r.content

# ─── text helpers ─────────────────────────────────────────────────────────────

def clean_text(s: str | None) -> str:
    if not s:
        return ""
    return re.sub(r"\s+", " ", s).strip()


def is_boilerplate(s: str) -> bool:
    return any(p.search(s) for p in BOILERPLATE_PATTERNS)


def host_of(url: str) -> str:
    n = urlparse(url).netloc.lower()
    return n[4:] if n.startswith("www.") else n


def is_download_host(href: str) -> bool:
    low = href.lower()
    return any(h in low for h in DOWNLOAD_HOSTS)

# ─── listing ──────────────────────────────────────────────────────────────────

def parse_listing_links(html: str, base: str) -> list[str]:
    soup = BeautifulSoup(html, "lxml")
    host = urlparse(base).netloc
    urls: list[str] = []
    seen: set[str] = set()

    def push(href: str | None):
        if not href:
            return
        absu = urljoin(base, href)
        p = urlparse(absu)
        if p.netloc != host:
            return
        if not SLUG_PATH_RE.match(p.path):
            return
        if BLOCKLIST.search(p.path):
            return
        clean = f"{base.rstrip('/')}{p.path.rstrip('/')}/"
        if clean in seen:
            return
        seen.add(clean)
        urls.append(clean)

    for h in soup.select("h2.entry-title a, h3.entry-title a"):
        push(h.get("href"))
    if urls:
        return urls
    for a in soup.find_all("a", href=True):
        push(a["href"])
    return urls

# ─── sitemap fallback ─────────────────────────────────────────────────────────

def sitemap_urls(fetcher: Fetcher, base: str) -> list[str]:
    for name in SITEMAP_NAMES:
        xml = fetcher.get(f"{base}/{name}")
        if xml:
            logging.info("sitemap hit: %s/%s", base, name)
            return _walk_sitemap(fetcher, base, xml, depth=0)
    return []


def _walk_sitemap(fetcher: Fetcher, base: str, xml: str, depth: int) -> list[str]:
    host = urlparse(base).netloc
    urls, seen = [], set()
    for loc in re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", xml):
        if loc.endswith(".xml") and depth == 0:
            child = fetcher.get(loc)
            if child:
                urls.extend(_walk_sitemap(fetcher, base, child, depth + 1))
            continue
        p = urlparse(loc)
        if p.netloc != host or not SLUG_PATH_RE.match(p.path):
            continue
        if BLOCKLIST.search(p.path):
            continue
        clean = f"{base.rstrip('/')}{p.path.rstrip('/')}/"
        if clean in seen:
            continue
        seen.add(clean)
        urls.append(clean)
    return urls

# ─── detection ────────────────────────────────────────────────────────────────

def detect_title(soup: BeautifulSoup, url: str) -> str | None:
    cands: list[str] = []
    for sel in ("h1.entry-title", "h1.post-title", "h1"):
        el = soup.select_one(sel)
        if el and el.get_text(strip=True):
            cands.append(el.get_text(" ", strip=True))
            break
    og = soup.find("meta", property="og:title")
    if og and og.get("content"):
        cands.append(og["content"])
    for c in cands:
        t = re.sub(r"\s*[-|]\s*(SteamRIP|AnkerGames).*$", "", c, flags=re.IGNORECASE).strip()
        if t:
            return t
    slug = urlparse(url).path.strip("/").split("/")[-1]
    return " ".join(w.capitalize() for w in slug.split("-")) if slug else None


def _img_src(img: Tag, base: str) -> str | None:
    for attr in ("src", "data-src", "data-lazy-src", "data-original"):
        v = img.get(attr)
        if v and not v.startswith("data:"):
            return urljoin(base, v)
    srcset = img.get("srcset") or img.get("data-srcset")
    if srcset:
        for part in reversed(srcset.split(",")):
            bits = part.strip().split()
            if bits:
                return urljoin(base, bits[0])
    return None


def _img_width_ok(img: Tag) -> bool:
    w = img.get("width")
    if w and str(w).isdigit() and int(w) < 200:
        return False
    srcset = img.get("srcset") or ""
    widths = [int(x) for x in re.findall(r"(\d+)w", srcset)]
    if widths and max(widths) < 200:
        return False
    return True


def _block_after_heading(heading: Tag) -> list:
    start = heading
    if heading.name in ("strong", "b"):
        start = heading.find_parent(["p", "div", "section", "article"]) or heading
    block = []
    for sib in start.next_siblings:
        if isinstance(sib, Tag) and sib.name in ("h1", "h2", "h3", "h4", "h5", "h6"):
            break
        block.append(sib)
    return block


def _find_heading(soup: BeautifulSoup, needle: str) -> Tag | None:
    low = needle.lower()
    for tag in soup.find_all(["h1", "h2", "h3", "h4", "h5", "h6", "strong", "b"]):
        if low in tag.get_text(" ", strip=True).lower():
            return tag
    return None


def _iter_paragraphs(node) -> list[Tag]:
    if not isinstance(node, Tag):
        return []
    if node.name == "p":
        return [node]
    return node.find_all("p")


def _iter_imgs(node) -> Iterable[Tag]:
    if not isinstance(node, Tag):
        return []
    if node.name == "img":
        return [node]
    return node.find_all("img")


def detect_screenshots(soup: BeautifulSoup, url: str) -> list[str]:
    shots, seen = [], set()
    heading = _find_heading(soup, "screenshot")
    if heading is not None:
        for node in _block_after_heading(heading):
            for img in _iter_imgs(node):
                src = _img_src(img, url)
                if not src or IMG_EXCLUDE.search(src) or src in seen:
                    continue
                seen.add(src)
                shots.append(src)
    if shots:
        return shots
    content = soup.select_one(".entry-content, article, main") or soup
    for img in content.find_all("img"):
        src = _img_src(img, url)
        if not src or IMG_EXCLUDE.search(src) or src in seen:
            continue
        if not _img_width_ok(img):
            continue
        seen.add(src)
        shots.append(src)
    return shots


def detect_cover(soup: BeautifulSoup, url: str) -> str | None:
    og = soup.find("meta", property="og:image")
    if og and og.get("content"):
        return urljoin(url, og["content"])
    img = soup.select_one("img.wp-post-image")
    if img and img.get("src"):
        return urljoin(url, img["src"])
    shots = detect_screenshots(soup, url)
    return shots[0] if shots else None


def detect_trailer(soup: BeautifulSoup, url: str) -> str | None:
    for iframe in soup.find_all("iframe", src=True):
        src = iframe["src"]
        if any(h in src for h in ("youtube", "youtu.be", "vimeo", "streamable")):
            return urljoin(url, src)
    for a in soup.find_all("a", href=True):
        h = a["href"]
        if "youtu.be/" in h or "youtube.com/watch" in h:
            m = re.search(r"(?:youtu\.be/|v=)([A-Za-z0-9_-]{6,})", h)
            if m:
                return f"https://www.youtube.com/embed/{m.group(1)}"
    return None


def detect_description(soup: BeautifulSoup, url: str) -> str | None:
    content = soup.select_one(".entry-content, article, main") or soup

    heading = _find_heading(content, "description")
    if heading is not None:
        paras = []
        for node in _block_after_heading(heading):
            for p in _iter_paragraphs(node):
                txt = clean_text(p.get_text(" ", strip=True))
                if txt and not is_boilerplate(txt):
                    paras.append(txt)
        if paras:
            return " ".join(paras)

    boundaries = ("screenshot", "requirement", "download", "install")
    paras: list[str] = []
    stop = False
    for tag in content.find_all(["p", "h1", "h2", "h3", "h4", "h5", "h6"]):
        if tag.name in ("h1", "h2", "h3", "h4", "h5", "h6"):
            if any(b in tag.get_text(" ", strip=True).lower() for b in boundaries):
                stop = True
            continue
        if stop:
            continue
        txt = clean_text(tag.get_text(" ", strip=True))
        if txt and not is_boilerplate(txt):
            paras.append(txt)
    if paras:
        return " ".join(paras)

    for meta_attr in ({"property": "og:description"}, {"name": "description"}):
        m = soup.find("meta", attrs=meta_attr)
        if m and m.get("content"):
            t = clean_text(m["content"])
            if t and not is_boilerplate(t):
                return t
    return None


def detect_details(soup: BeautifulSoup) -> tuple[dict, str | None]:
    details: dict = {}
    size_val: str | None = None
    content = soup.select_one(".entry-content, article, main") or soup

    def put(label: str, value: str):
        nonlocal size_val
        key = DETAIL_KEYS.get(label.strip().lower())
        if not key:
            return
        v = clean_text(value)
        if not v:
            return
        if key == "genres":
            details["genres"] = [g.strip() for g in re.split(r"[,/|]", v) if g.strip()]
        elif key == "size":
            size_val = v
        else:
            details[key] = v

    for tr in content.find_all("tr"):
        cells = tr.find_all(["td", "th"])
        if len(cells) >= 2:
            put(cells[0].get_text(" ", strip=True).rstrip(":"),
                cells[1].get_text(" ", strip=True))

    for dl in content.find_all("dl"):
        for dt, dd in zip(dl.find_all("dt"), dl.find_all("dd")):
            put(dt.get_text(" ", strip=True).rstrip(":"),
                dd.get_text(" ", strip=True))

    for p in content.find_all("p"):
        strong = p.find("strong") or p.find("b")
        if not strong:
            continue
        label = strong.get_text(" ", strip=True).rstrip(":")
        head = strong.get_text(" ", strip=True)
        full = p.get_text(" ", strip=True)
        rest = full[len(head):].strip() if full.startswith(head) else ""
        if rest.startswith(":"):
            rest = rest[1:].strip()
        put(label, rest)

    return details, size_val


def detect_requirements(soup: BeautifulSoup) -> dict:
    out = {"minimum": {}, "recommended": {}}
    content = soup.select_one(".entry-content, article, main") or soup

    current: str | None = None
    for tag in content.find_all(["h1", "h2", "h3", "h4", "h5", "h6", "li", "p", "tr"]):
        if tag.name in ("h1", "h2", "h3", "h4", "h5", "h6"):
            t = tag.get_text(" ", strip=True).lower()
            if "minimum" in t:
                current = "minimum"
            elif "recommended" in t or "recommand" in t:
                current = "recommended"
            continue
        if current is None:
            continue
        if tag.name == "tr":
            cells = [c.get_text(" ", strip=True) for c in tag.find_all(["td", "th"])]
            if len(cells) >= 2:
                line = f"{cells[0]}: {cells[1]}"
            elif cells:
                line = cells[0]
            else:
                continue
        else:
            line = tag.get_text(" ", strip=True)
        m = re.match(r"([A-Za-z ]+?)\s*:\s*(.+)", line)
        if not m:
            continue
        key = REQ_KEYS.get(m.group(1).strip().lower())
        if not key:
            continue
        out[current].setdefault(key, clean_text(m.group(2)))
    return out


def detect_sizes(soup: BeautifulSoup, size_label: str | None) -> list[str]:
    sizes: list[str] = []
    seen: set[str] = set()

    def push(v: str):
        if v.lower() in seen:
            return
        seen.add(v.lower())
        sizes.append(v)

    if size_label:
        m = SIZE_RE.search(size_label)
        if m:
            push(f"{m.group(1)} {m.group(2).upper()}")

    content = soup.select_one(".entry-content, article, main") or soup
    for m in SIZE_RE.finditer(content.get_text(" ", strip=True)):
        push(f"{m.group(1)} {m.group(2).upper()}")
        if len(sizes) >= 8:
            break
    return sizes


def detect_downloads(soup: BeautifulSoup, url: str) -> list[dict]:
    out, seen = [], set()
    for a in soup.find_all("a", href=True):
        href = a["href"]
        if not is_download_host(href):
            continue
        absu = urljoin(url, href)
        if absu in seen:
            continue
        seen.add(absu)
        label = clean_text(a.get_text(" ", strip=True)) or host_of(absu)
        out.append({"host": host_of(absu), "url": absu, "label": label})
    return out


def follow_download_hop(fetcher: Fetcher, soup: BeautifulSoup, url: str) -> list[dict]:
    for a in soup.find_all("a", href=True):
        href = a["href"].lower()
        txt = a.get_text(" ", strip=True).lower()
        if "/download" in href or "download" in txt:
            nxt = urljoin(url, a["href"])
            html = fetcher.get(nxt)
            if not html:
                break
            s2 = BeautifulSoup(html, "lxml")
            dl = detect_downloads(s2, nxt)
            if dl:
                return dl
            break
    return []

# ─── game page ────────────────────────────────────────────────────────────────

def parse_game(fetcher: Fetcher, url: str, source: str) -> dict | None:
    html = fetcher.get(url)
    if not html:
        return None
    soup = BeautifulSoup(html, "lxml")
    slug = urlparse(url).path.strip("/").split("/")[-1]

    title = detect_title(soup, url)
    cover = detect_cover(soup, url)
    description = detect_description(soup, url)

    screenshots = detect_screenshots(soup, url)
    trailer = detect_trailer(soup, url)
    details, size_label = detect_details(soup)
    requirements = detect_requirements(soup)
    sizes = detect_sizes(soup, size_label)
    downloads = detect_downloads(soup, url)
    if not downloads:
        downloads = follow_download_hop(fetcher, soup, url)

    size = sizes[0] if sizes else None

    if not (title and cover and description):
        logging.info("dropping %s — missing mandatory field (title/cover/description)", url)
        return None
    if not downloads and not size:
        logging.info("dropping %s — no downloads and no size", url)
        return None

    return {
        "title": title,
        "slug": slug,
        "url": url,
        "source": source,
        "cover": cover,
        "screenshots": screenshots,
        "trailer": trailer,
        "description": description,
        "details": details,
        "requirements": requirements,
        "size": size,
        "sizes": sizes,
        "downloads": downloads,
    }

# ─── crawl ────────────────────────────────────────────────────────────────────

def resolve_anker_base(fetcher: Fetcher) -> tuple[str | None, str | None]:
    for base in ANKER_TLDS:
        html = fetcher.get(base + "/")
        if html and "anker" in html.lower():
            tld = urlparse(base).netloc
            logging.info("ankergames live on %s", base)
            return base, tld
        logging.info("ankergames dead: %s", base)
    return None, None


def crawl_source(fetcher: Fetcher, base: str, source: str,
                 max_pages: int, max_games: int) -> list[dict]:
    urls: list[str] = []
    seen: set[str] = set()

    for page in range(1, max_pages + 1):
        target = f"{base}/" if page == 1 else f"{base}/page/{page}/"
        html = fetcher.get(target)
        if not html:
            logging.info("%s page %d — empty, stopping", source, page)
            break
        found = parse_listing_links(html, base)
        if not found:
            logging.info("%s page %d — 0 slugs, stopping", source, page)
            break
        for u in found:
            if u in seen:
                continue
            seen.add(u)
            urls.append(u)
        logging.info("%s page %d — %d cumulative urls", source, page, len(urls))
        if len(urls) >= max_games:
            break

    if not urls:
        logging.info("%s listing empty, sitemap fallback", source)
        urls = sitemap_urls(fetcher, base)[:max_games]

    urls = urls[:max_games]
    games: list[dict] = []
    for i, u in enumerate(urls, 1):
        logging.info("%s [%d/%d] %s", source, i, len(urls), u)
        try:
            g = parse_game(fetcher, u, source)
            if g:
                games.append(g)
        except Exception as e:
            logging.exception("parse failed %s: %s", u, e)
    return games

# ─── merge / write ────────────────────────────────────────────────────────────

def dedupe_source(games: list[dict]) -> list[dict]:
    seen, out = set(), []
    for g in games:
        if g["slug"] in seen:
            continue
        seen.add(g["slug"])
        out.append(g)
    return out


def merge_sources(steam: list[dict], anker: list[dict]) -> list[dict]:
    out: list[dict] = []
    used: dict[str, str] = {}
    for pool in (dedupe_source(steam), dedupe_source(anker)):
        for g in pool:
            slug = g["slug"]
            if slug in used:
                if used[slug] == g["source"]:
                    continue
                cand = f"{slug}-{g['source']}"
                while cand in used:
                    cand = f"{cand}-{g['source']}"
                g["slug"] = cand
                slug = cand
            used[slug] = g["source"]
            out.append(g)
    return out


def enforce_budget(games: list[dict]) -> list[dict]:
    total = len(games)
    budget = int(total * 0.10)
    kept, empties = [], 0
    for g in games:
        if not (g.get("title") and g.get("cover") and g.get("description")):
            continue
        if not g["downloads"]:
            if not g.get("size") or empties >= budget:
                continue
            empties += 1
        kept.append(g)
    return kept


def mirror_covers(fetcher: Fetcher, games: list[dict], covers_dir: Path) -> int:
    covers_dir.mkdir(parents=True, exist_ok=True)
    n = 0
    for g in games:
        url = g.get("cover")
        if not url:
            continue
        ext = ".jpg"
        m = IMG_EXT_RE.search(url)
        if m:
            ext = "." + m.group(1).lower().replace("jpeg", "jpg")
        dest = covers_dir / f"{g['slug']}{ext}"
        if dest.exists() and dest.stat().st_size > 200:
            g["cover_local"] = f"covers/{dest.name}"
            continue
        data = fetcher.get_bytes(url)
        if not data or len(data) < 200:
            logging.warning("cover download failed: %s", url)
            continue
        dest.write_bytes(data)
        g["cover_local"] = f"covers/{dest.name}"
        n += 1
    logging.info("mirrored %d covers → %s", n, covers_dir)
    return n


def write_catalog(games: list[dict], out_path: Path) -> dict:
    payload = {
        "scraped_at": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "count": len(games),
        "games": games,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    logging.info("wrote %s (%d games)", out_path, len(games))
    return payload


def write_report(report_path: Path, payload: dict, by_source: dict, anker_tld: str | None):
    data = {
        "scraped_at": payload["scraped_at"],
        "count": payload["count"],
        "count_by_source": by_source,
        "anker_tld": anker_tld,
    }
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def update_readme_tld(readme_path: Path, tld: str | None):
    if not tld or not readme_path.exists():
        return
    txt = readme_path.read_text(encoding="utf-8")
    block = f"<!-- ANKER_TLD:START -->\n`{tld}`\n<!-- ANKER_TLD:END -->"
    if "<!-- ANKER_TLD:START -->" in txt:
        txt = re.sub(
            r"<!-- ANKER_TLD:START -->.*?<!-- ANKER_TLD:END -->",
            block, txt, flags=re.DOTALL,
        )
    else:
        txt += f"\n\n## AnkerGames TLD (last scrape)\n\n{block}\n"
    readme_path.write_text(txt, encoding="utf-8")

# ─── main ─────────────────────────────────────────────────────────────────────

def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--pages", type=int, default=8)
    p.add_argument("--max-games", type=int, default=200, help="per source")
    p.add_argument("--delay", type=float, default=1.5)
    p.add_argument("--jitter", type=float, default=0.7)
    p.add_argument("--timeout", type=float, default=25.0)
    p.add_argument("--out", type=Path, default=Path("catalog/catalog.json"))
    p.add_argument("--report", type=Path, default=Path("catalog/scrape_report.json"))
    p.add_argument("--readme", type=Path, default=Path("README.md"))
    p.add_argument("--sources", nargs="+", default=["steamrip", "ankergames"])
    p.add_argument("--mirror-covers", action="store_true",
                   help="télécharge chaque cover dans catalog/covers/ et ajoute cover_local")
    p.add_argument("--log", default="INFO")
    args = p.parse_args()

    logging.basicConfig(level=getattr(logging, args.log.upper(), logging.INFO),
                        format="%(asctime)s %(levelname)s %(message)s")

    session = build_session()
    fetcher = Fetcher(session, delay=args.delay, jitter=args.jitter, timeout=args.timeout)

    steamrip_games: list[dict] = []
    anker_games: list[dict] = []
    anker_tld: str | None = None

    if "steamrip" in args.sources:
        steamrip_games = crawl_source(fetcher, "https://steamrip.com", "steamrip",
                                      args.pages, args.max_games)

    if "ankergames" in args.sources:
        base, tld = resolve_anker_base(fetcher)
        anker_tld = tld
        if base:
            anker_games = crawl_source(fetcher, base, "ankergames",
                                       args.pages, args.max_games)
        else:
            logging.warning("ankergames unreachable across .com/.net/.to")

    merged = merge_sources(steamrip_games, anker_games)
    merged = enforce_budget(merged)

    if args.mirror_covers:
        mirror_covers(fetcher, merged, args.out.parent / "covers")

    payload = write_catalog(merged, args.out)
    by_source = {
        "steamrip": sum(1 for g in merged if g["source"] == "steamrip"),
        "ankergames": sum(1 for g in merged if g["source"] == "ankergames"),
    }
    write_report(args.report, payload, by_source, anker_tld)
    update_readme_tld(args.readme, anker_tld)

    print(json.dumps({
        "count": payload["count"],
        "by_source": by_source,
        "anker_tld": anker_tld,
        "out": str(args.out),
    }, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
