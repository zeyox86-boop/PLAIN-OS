# -*- coding: utf-8 -*-
import requests, re
from bs4 import BeautifulSoup
from urllib.parse import urlparse, urljoin

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
S = requests.Session()
S.headers.update({"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"})

GAME_URL = "https://ankergames.net/game/grand-theft-auto-iii"
LIST_URL = "https://ankergames.net/games-list"

def dump(u, deep=True):
    print("=" * 72)
    print("URL:", u)
    try:
        r = S.get(u, timeout=25)
    except Exception as e:
        print("EXC:", e); return
    print("status", r.status_code, "| len", len(r.text))
    if r.status_code != 200: return
    html = r.text
    soup = BeautifulSoup(html, "lxml")
    h1 = soup.find("h1")
    print("h1:", h1.get_text(strip=True) if h1 else None)
    t = soup.find("title")
    print("title:", t.get_text(strip=True)[:120] if t else None)
    if not deep: return

    kws = ["pixeldrain","gofile","mega.nz","1fichier","mediafire","krakenfiles",
           "workupload","rapidgator","ddownload","dropbox","send.now","bowfile",
           "uploadhaven","hexupload","fikper","datanodes","akirabox","fileditch",
           "/download","downloadUrl","download_url","__NEXT_DATA__","__NUXT__","window.__"]
    for kw in kws:
        n = len(re.findall(re.escape(kw), html, re.I))
        if n: print("  kw", kw, "->", n)

    hrefs = [a["href"] for a in soup.find_all("a", href=True)]
    hosts = {}
    for h in hrefs:
        full = h if h.startswith("http") else urljoin(u, h)
        d = urlparse(full).netloc.replace("www.", "")
        hosts[d] = hosts.get(d, 0) + 1
    print("hosts:", sorted(hosts.items(), key=lambda x: -x[1])[:12])

    dl = [h for h in hrefs if re.search(
        r"download|/dl|/go/|pixel|gofile|mega|mediafire|1fichier|kraken|workupload|"
        r"rapidgator|ddownload|dropbox|send\.now|bowfile|hexupload|fikper|akirabox|fileditch", h, re.I)]
    print("download-ish <a>:", len(dl))
    for h in dl[:25]: print("   ", h[:180])

    print("buttons:", len(soup.find_all("button")))
    for b in soup.find_all("button")[:25]:
        txt = (b.get_text(strip=True) or "")[:50]
        attrs = {k: str(v)[:90] for k, v in b.attrs.items() if k != "class"}
        print("  BTN", repr(txt), attrs)

    for sel in ["a[href*='download']","a[href*='/dl']","[data-url]","[data-href]",
                "[data-file]","[data-link]","[data-download]","iframe",
                ".download-btn",".dl-btn","#download","#downloads","[onclick]"]:
        els = soup.select(sel)
        if els:
            print("  SEL", sel, "->", len(els))
            for e in els[:3]:
                print("      ", str(e)[:280].replace("\n", " "))

    print("scripts inline (download/api):")
    for sc in soup.find_all("script"):
        txt = sc.string or sc.get_text() or ""
        if txt and re.search(r"download|pixeldrain|gofile|/api/|fetch\(", txt, re.I) and len(txt) < 40000:
            print("   len", len(txt), ":", txt[:350].replace("\n", " "))

    for sc in soup.find_all("script", attrs={"type": "application/ld+json"}):
        print("LD+JSON:", (sc.string or "")[:250].replace("\n", " "))

    for m in re.finditer(r"(window\.__[A-Z_]+|__NEXT_DATA__)\s*=", html):
        print("JSON blob:", m.group(0))

dump(GAME_URL, deep=True)
dump(LIST_URL, deep=False)
print("=" * 72)
print("pages /game/ dans le HTML de la fiche:")
r = S.get(GAME_URL, timeout=25)
soup = BeautifulSoup(r.text, "lxml")
gl = [a["href"] for a in soup.find_all("a", href=True) if "/game/" in a["href"]]
print("  count:", len(gl), gl[:10])