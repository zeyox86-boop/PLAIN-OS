# -*- coding: utf-8 -*-
import importlib.util, re, collections
from urllib.parse import urlparse

spec = importlib.util.spec_from_file_location("dl", r"scripts\download_all.py")
dl = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dl)

urls = dl.discover()
print("URLs sitemap:", len(urls))
gta = [u for u in urls if dl.prio(u) == 0]
print("GTA:", len(gta), gta[:3])

samples = gta[:1] + urls[:2]
for u in samples:
    print("=" * 72)
    print("URL:", u)
    try:
        r = dl.S().get(u, timeout=25)
    except Exception as e:
        print("EXC:", e)
        continue
    print("status:", r.status_code, "| taille html:", len(r.text))
    if r.status_code != 200:
        print("-> bloque/erreur serveur, rien a analyser")
        continue
    soup = dl.BeautifulSoup(r.text, "lxml")
    h1 = soup.find("h1")
    print("h1:", h1.get_text(strip=True) if h1 else None)
    t = soup.find("title")
    print("title:", (t.get_text(strip=True)[:120] if t else None))

    hrefs = [a["href"] for a in soup.find_all("a", href=True)]
    print("liens <a> total:", len(hrefs))
    hosts = collections.Counter(
        urlparse(h).netloc.replace("www.", "") for h in hrefs if h.startswith("http")
    )
    print("top hosts:", hosts.most_common(12))

    like = [h for h in hrefs if re.search(
        r"download|dl\.|pixel|gofile|mega\.|mediafire|1fichier|kraken|"
        r"workupload|rapidgator|ddownload|dropbox|send\.now|bowfile|"
        r"uploadhaven|hexupload|fikper|datanodes|akirabox|fileditch", h, re.I)]
    print("liens download-like:", len(like))
    for h in like[:15]:
        print("   ", h[:170])

    print("-- 25 premiers hrefs --")
    for h in hrefs[:25]:
        print("   ", h[:170])

    print("-- selecteurs utiles --")
    for sel in ["a[href*='download']", "button", "[data-url]", "[data-href]",
                "[data-file]", "[data-link]", "iframe", ".dl-btn", ".download"]:
        n = len(soup.select(sel))
        if n:
            print("  ", sel, "->", n)

    g = dl.scrape_one(u)
    print("scrape_one ->", "OK: " + g["title"] if g else "None (rejete)")