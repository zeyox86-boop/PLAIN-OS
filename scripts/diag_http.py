# -*- coding: utf-8 -*-
import requests, re

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
h = {
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}

targets = [
    "https://ankergames.net/",
    "https://ankergames.net/game/grand-theft-auto-iii",
    "https://ankergames.net/games-list",
]

for u in targets:
    print("=" * 72)
    print("URL:", u)
    try:
        r = requests.get(u, headers=h, timeout=25, allow_redirects=True)
    except Exception as e:
        print("EXC:", e); continue
    print("STATUS:", r.status_code)
    for k in ("Retry-After", "CF-RAY", "Server", "cf-cache-status", "Content-Type", "Content-Length"):
        if k in r.headers:
            print(f"  {k}: {r.headers[k]}")
    print("  tout les headers:", dict(r.headers))
    body = r.text or ""
    print("  body len:", len(body))
    print("  --- debut body ---")
    print(body[:800])
    print("  --- fin ---")
    if r.status_code == 200:
        m = re.search(r"<h1[^>]*>(.*?)</h1>", body, re.S | re.I)
        print("  H1:", re.sub(r"<[^>]+>", "", m.group(1)).strip()[:120] if m else None)
        print("  kw pixeldrain:", len(re.findall(r"pixeldrain", body, re.I)))
        print("  kw gofile:", len(re.findall(r"gofile", body, re.I)))
        print("  kw /game/ links:", len(re.findall(r'href="[^"]*/game/[^"]*"', body, re.I)))
    break  # on ne teste qu'une URL, les autres seraient juste du spam