"""DOM extractors modelled on NinoGames' scrape shape for the same site family.

Per game page:
    title, slug           — h1 → og:title → slug
    cover                 — og:image → post-image → first screenshot
    screenshots[]         — Screenshots heading block → fallback content images
    trailer               — YouTube/Vimeo iframe or link
    description           — explicit block → content <p>s before Screenshot/SysReq/Download → og:description
    details{}             — developer, publisher, release_date, genres[], platform, language, version, drm, size
    requirements{}        — minimum / recommended (os, cpu, ram, gpu, storage, directx)
    sizes[]               — labeled regex → generic regex
    downloads[]           — mapped file hosts
"""
import re
from urllib.parse import urljoin, urlparse

from bs4 import BeautifulSoup

HOST_HINTS = {
    "datanodes.": "datanodes", "gofile.io": "gofile", "1fichier.": "1fichier",
    "mega.nz": "mega", "pixeldrain.": "pixeldrain", "drive.google.": "gdrive",
    "mediafire.": "mediafire", "workupload.": "workupload", "akirabox.": "akirabox",
    "fileditch.": "fileditch", "bulkydrive.": "bulkydrive", "dropbox.": "dropbox",
    "send.now": "sendnow", "filespayout.": "filespayout", "bowfile.": "bowfile",
    "uploadhaven.": "uploadhaven", "krakenfiles.": "krakenfiles", "hexupload.": "hexupload",
    "fikper.": "fikper", "mixdrop.": "mixdrop", "vikingfile.": "vikingfile",
    "ddownload.": "ddownload", "rapidgator.": "rapidgator", "nitroflare.": "nitroflare",
}

SIZE_LABEL_RE = re.compile(
    r"(?:game\s+|download\s+|total\s+|repack\s+)?size\s*[:\-–]\s*([\d.,]+\s*[GMKT]B)",
    re.IGNORECASE,
)
SIZE_RE = re.compile(r"\b(\d+(?:\.\d+)?)\s?(GB|MB|TB)\b", re.IGNORECASE)
SUFFIX_RE = re.compile(
    r"\s*[-|–—]\s*(?:SteamRIP|AnkerGames?|Free Downloads?|Free PC Games?|Pre-?installed)?\s*$",
    re.IGNORECASE,
)

BOILER_PATTERNS = [
    re.compile(r"^.{0,120}?\b(?:free download|pre-?installed|direct link|repack)\b.{0,120}?\.",
               re.IGNORECASE),
    re.compile(r"\bClick (?:the |on )?(?:download|l)[^.]*?button[^.]*?\.", re.IGNORECASE),
    re.compile(r"\b(?:your |the )?download (?:will |should )?begin(?:s)?[^.]*?\.", re.IGNORECASE),
    re.compile(r"\bif you have any questions[^.]*?\.", re.IGNORECASE),
    re.compile(r"\bpassword\b\s*[:=]\s*\S+", re.IGNORECASE),
]

DETAIL_LABELS = {
    "developer": "developer", "developers": "developer",
    "publisher": "publisher", "publishers": "publisher",
    "release date": "release_date", "release": "release_date", "released": "release_date",
    "genre": "genres", "genres": "genres", "category": "genres", "categories": "genres",
    "platform": "platform", "platforms": "platform",
    "language": "language", "languages": "language",
    "size": "size", "game size": "size", "repack size": "size",
    "version": "version", "game version": "version", "update": "version", "updated": "version",
    "protection": "drm", "drm": "drm",
}

REQ_LABELS = {
    "os": "os", "operating system": "os",
    "cpu": "cpu", "processor": "cpu", "cpu processor": "cpu",
    "ram": "ram", "memory": "ram",
    "gpu": "gpu", "graphics": "gpu", "video card": "gpu", "graphics card": "gpu",
    "storage": "storage", "disk": "storage", "disk space": "storage",
    "hard drive": "storage", "hard disk": "storage", "hdd space": "storage",
    "directx": "directx", "direct x": "directx",
}

STOP_HEADING_RE = re.compile(
    r"^\s*(screenshots?|system requirements?|minimum requirements?|"
    r"recommended requirements?|download(?: links?)?|install(?:ation)?|"
    r"how to install|notes?|game details)\b",
    re.IGNORECASE,
)


def soup(html: str) -> BeautifulSoup:
    return BeautifulSoup(html, "lxml")


def meta(s, prop):
    tag = s.find("meta", attrs={"property": prop}) or s.find("meta", attrs={"name": prop})
    return tag.get("content") if tag else None


def _int(v):
    try:
        return int(str(v).strip())
    except Exception:
        return None


def _clean_desc(text):
    if not text:
        return None
    t = re.sub(r"\s+", " ", text).strip()
    for pat in BOILER_PATTERNS:
        t = pat.sub("", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t or None


def slug_of(url):
    parts = [x for x in urlparse(url).path.split("/") if x]
    return parts[-1] if parts else None


def title_of(s, url=None):
    for sel in ("h1.entry-title", "h1.post-title", "h1", "title"):
        el = s.select_one(sel)
        if el:
            t = el.get_text(" ", strip=True)
            if t:
                return SUFFIX_RE.sub("", t).strip()
    og = meta(s, "og:title")
    if og:
        return SUFFIX_RE.sub("", og).strip()
    if url:
        slug = slug_of(url)
        if slug:
            return slug.replace("-", " ").title()
    return None


def cover_of(s):
    og = meta(s, "og:image")
    if og:
        return og
    for sel in ("article img.wp-post-image", "div.entry-content img",
                "article img", "img.wp-post-image"):
        img = s.select_one(sel)
        if img and img.get("src"):
            return img["src"]
    return None


def screenshots_of(s, base, cover=None):
    out, seen = [], set()

    # Pass 1: images inside an explicit "Screenshots" section
    for h in s.find_all(re.compile("^h[1-6]$")):
        if "screenshot" in h.get_text(" ", strip=True).lower():
            sib = h.find_next_sibling()
            while sib is not None and sib.name not in ("h1", "h2"):
                for img in sib.find_all("img"):
                    src = (img.get("src") or img.get("data-src") or
                           img.get("data-lazy-src") or img.get("data-original"))
                    if not src or src.startswith("data:"):
                        continue
                    full = urljoin(base, src)
                    if full == cover or full in seen:
                        continue
                    seen.add(full)
                    out.append(full)
                sib = sib.find_next_sibling()
            if out:
                return out

    # Pass 2: fallback — all content images, filtered
    containers = s.select("div.entry-content, div.post-content, article") or [s]
    for container in containers:
        for img in container.find_all("img"):
            src = (img.get("src") or img.get("data-src") or
                   img.get("data-lazy-src") or img.get("data-original"))
            if not src or src.startswith("data:"):
                continue
            low = src.lower()
            if any(b in low for b in ("avatar", "gravatar", "emoji", "icon",
                                      "logo", "sprite", "pixel", "ad-", "banner")):
                continue
            w = _int(img.get("width")); h = _int(img.get("height"))
            if (w and w < 200) or (h and h < 110):
                continue
            full = urljoin(base, src)
            if full == cover or full in seen:
                continue
            seen.add(full)
            out.append(full)
        if out:
            break
    return out


def trailer_of(s):
    for iframe in s.find_all("iframe"):
        src = (iframe.get("src") or "").lower()
        if any(k in src for k in ("youtube", "youtu.be", "vimeo", "streamable")):
            return iframe.get("src")
    for a in s.find_all("a", href=True):
        href = a["href"].lower()
        if "youtube.com/watch" in href or "youtu.be/" in href:
            return a["href"]
    return None


def _record_detail(pairs, label, val):
    if not label or not val:
        return
    canonical = DETAIL_LABELS.get(label.strip().lower().rstrip(":").strip())
    if not canonical:
        return
    v = re.sub(r"\s+", " ", val).strip()
    if not v:
        return
    if canonical == "genres":
        parts = [x.strip() for x in re.split(r",|/|\|", v) if x.strip()]
        genres = pairs.setdefault("genres", [])
        for p in parts:
            if p not in genres:
                genres.append(p)
    elif canonical == "language":
        parts = [x.strip() for x in re.split(r",|/", v) if x.strip()]
        if len(parts) > 1:
            pairs.setdefault("language", v)
        else:
            pairs.setdefault("language", v)
    else:
        pairs.setdefault(canonical, v)


def details_of(s):
    """Parse Game Details: tables, definition lists, or <p>/<li> with <strong>."""
    pairs = {}

    # 1. Tables — <tr><td>Label</td><td>Value</td></tr>
    for table in s.select("table"):
        for tr in table.select("tr"):
            cells = tr.find_all(["td", "th"])
            if len(cells) >= 2:
                _record_detail(pairs,
                               cells[0].get_text(" ", strip=True),
                               cells[1].get_text(" ", strip=True))

    # 2. <dl><dt><dd>
    for dl in s.select("dl"):
        dts = dl.find_all("dt")
        dds = dl.find_all("dd")
        for dt, dd in zip(dts, dds):
            _record_detail(pairs, dt.get_text(" ", strip=True),
                           dd.get_text(" ", strip=True))

    # 3. <p>/<li> with <strong>/<b> label
    for el in s.select("p, li"):
        strong = el.find(["strong", "b"])
        if not strong:
            continue
        label = strong.get_text(" ", strip=True)
        full = el.get_text(" ", strip=True)
        if not full.startswith(label):
            continue
        val = full[len(label):].lstrip(": ").strip()
        _record_detail(pairs, label, val)

    return pairs


def _split_kv(line):
    m = re.match(r"^([A-Za-z][A-Za-z0-9 /\-]{1,34}?)\s*[:=]\s*(.+)$", line)
    if m:
        return m.group(1).strip().lower(), m.group(2).strip()
    return None, None


def _req_record(bucket, raw_label, raw_val):
    key = REQ_LABELS.get(raw_label.strip().lower().rstrip(":"))
    if not key:
        return
    v = re.sub(r"\s+", " ", raw_val).strip()
    if v:
        bucket.setdefault(key, v)


def requirements_of(s):
    """System Requirements — Minimum + Recommended blocks."""
    out = {"minimum": {}, "recommended": {}}
    current = None

    for h in s.find_all(re.compile("^h[1-6]$")):
        t = h.get_text(" ", strip=True).lower()
        if "recommended" in t and "requirement" in t:
            current = "recommended"
        elif "minimum" in t and "requirement" in t:
            current = "minimum"
        elif "system requirement" in t:
            current = "minimum"
        elif current and h.name in ("h1", "h2") and "requirement" not in t:
            current = None
        if not current:
            continue
        sib = h.find_next_sibling()
        while sib is not None and sib.name not in ("h1", "h2"):
            if sib.name in ("ul", "ol"):
                for li in sib.find_all("li"):
                    k, v = _split_kv(li.get_text(" ", strip=True))
                    if k:
                        _req_record(out[current], k, v)
            elif sib.name == "table":
                for tr in sib.find_all("tr"):
                    cells = tr.find_all(["td", "th"])
                    if len(cells) >= 2:
                        _req_record(out[current],
                                    cells[0].get_text(" ", strip=True),
                                    cells[1].get_text(" ", strip=True))
            elif sib.name == "p":
                k, v = _split_kv(sib.get_text(" ", strip=True))
                if k:
                    _req_record(out[current], k, v)
            sib = sib.find_next_sibling()

    # drop empty buckets
    return {k: v for k, v in out.items() if v}


def description_of(s):
    # 1. explicit description block
    for sel in ('[itemprop="description"]', "div.description",
                "div.game-description", ".post-description"):
        el = s.select_one(sel)
        if el:
            txt = _clean_desc(el.get_text(" ", strip=True))
            if txt and len(txt) > 60:
                return txt

    # 2. entry-content <p>s up to the first stop heading
    content = s.select_one("div.entry-content") or s.select_one("div.post-content")
    if content:
        buf = []
        for el in content.children:
            name = getattr(el, "name", None)
            if name in ("h1", "h2", "h3", "h4", "h5", "h6"):
                if STOP_HEADING_RE.match(el.get_text(" ", strip=True) or ""):
                    break
            elif name == "p":
                txt = el.get_text(" ", strip=True)
                # skip metadata lines like "Developer: ..."
                if re.match(r"^\s*(?:developer|publisher|release date|genre|"
                            r"size|language|platform|version|drm)\s*:",
                            txt, re.IGNORECASE):
                    continue
                c = _clean_desc(txt)
                if c and len(c) >= 40:
                    buf.append(c)
        if buf:
            joined = " ".join(buf)
            if len(joined) > 60:
                return joined

    # 3. og:description
    og = meta(s, "og:description")
    if og and len(og.strip()) > 60:
        clean = _clean_desc(og.strip())
        if clean and len(clean) > 60:
            return clean

    return None


def sizes_of(s, details=None):
    text = s.get_text(" ", strip=True)
    seen, out = set(), []

    if details and details.get("size"):
        v = re.sub(r"\s+", " ", details["size"]).upper().strip()
        if v:
            seen.add(v)
            out.append(v)

    for m in SIZE_LABEL_RE.finditer(text):
        v = re.sub(r"\s+", " ", m.group(1)).upper().strip()
        if v not in seen:
            seen.add(v)
            out.append(v)
    for m in SIZE_RE.finditer(text):
        v = f"{m.group(1)} {m.group(2).upper()}"
        if v not in seen:
            seen.add(v)
            out.append(v)
    return out


def download_links(s, base):
    out, seen = [], set()
    for a in s.find_all("a", href=True):
        full = urljoin(base, a["href"])
        low = full.lower()
        host = None
        for hint, name in HOST_HINTS.items():
            if hint in low:
                host = name
                break
        if not host or full in seen:
            continue
        seen.add(full)
        out.append({
            "host": host,
            "url": full,
            "label": (a.get_text(" ", strip=True) or "")[:120],
        })
    return out
