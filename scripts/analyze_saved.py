# -*- coding: utf-8 -*-
import re, json, os

html = open(r"scripts\out\grand-theft-auto-iii.html", encoding="utf-8").read()

print("===== LD+JSON complet =====")
for m in re.finditer(r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>', html, re.S):
    try:
        d = json.loads(m.group(1))
    except Exception:
        continue
    items = d if isinstance(d, list) else [d]
    for it in items:
        if it.get("@type") == "VideoGame":
            for k, v in it.items():
                print(f"  {k}: {str(v)[:220]}")

print("\n===== tous les generateDownloadUrl =====")
for m in re.finditer(r"generateDownloadUrl\((\d+)\)", html):
    seg = html[max(0, m.start() - 500):m.start() + 100]
    texts = [t.strip() for t in re.findall(r">([^<>]{2,80})<", seg) if t.strip()]
    print(f"  {m.group(0)} | textes autour: {texts[-6:]}")

gid = re.search(r"ankergames://game/(\d+)", html)
print("game id interne:", gid.group(1) if gid else None)

print("\n===== fetch block downloadManager =====")
dm = open(r"scripts\out\downloadManager.txt", encoding="utf-8").read()
i = dm.find("fetch(")
while i != -1:
    print("-----")
    print(dm[max(0, i - 250):i + 420])
    i = dm.find("fetch(", i + 1)

print("\n===== stats urls cachees =====")
for p in (r"catalog\anker_urls.txt", r"catalog\anker_done.json"):
    if os.path.exists(p):
        if p.endswith(".txt"):
            lines = [l.strip() for l in open(p, encoding="utf-8") if l.strip()]
            print(p, "->", len(lines), "urls |", sum(1 for u in lines if "/game/" in u), "sont /game/")
        else:
            arr = json.load(open(p, encoding="utf-8"))
            print(p, "->", len(arr), "|", sum(1 for u in arr if "/game/" in u), "sont /game/")