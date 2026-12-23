# -*- coding: utf-8 -*-
import requests, re, os

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
S = requests.Session()
S.headers.update({"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"})

U = "https://ankergames.net/game/grand-theft-auto-iii"
r = S.get(U, timeout=30)
html = r.text
print("status", r.status_code, "| len", len(html))
os.makedirs(r"scripts\out", exist_ok=True)

# 1) les blobs window.__XXX
print("\n========== window.__ blobs ==========")
for m in re.finditer(r"window\.(__[A-Za-z0-9_]+)\s*=", html):
    start = max(0, m.start() - 20)
    print("-", m.group(1), "| pos", m.start())
    print("   ", html[start:start + 400].replace("\n", " "))

# 2) contextes downloadUrl / download_url
print("\n========== downloadUrl context ==========")
for m in re.finditer(r"download(?:Url|_url)", html, re.I):
    print("   ...", html[max(0, m.start() - 250):m.start() + 350].replace("\n", " "), "...")

# 3) le script downloadManager (en entier dans un fichier)
print("\n========== downloadManager ==========")
scripts = re.findall(r"<script[^>]*>(.*?)</script>", html, re.S)
dm = None
for s in scripts:
    if "downloadManager" in s:
        dm = s
        break
if dm:
    open(r"scripts\out\downloadManager.txt", "w", encoding="utf-8").write(dm)
    print("taille:", len(dm), "-> scripts\\out\\downloadManager.txt")
    # lignes utiles
    for ln in dm.splitlines():
        if re.search(r"fetch|url|api|route|download|token|csrf|axios|post|get\(", ln, re.I):
            print("   |", ln.strip()[:200])
else:
    print("PAS TROUVE")

# 4) fin de la page : recherche de json avec id du jeu ou endpoints
print("\n========== x-data / wire / api ==========")
for m in re.finditer(r'(x-data="[^"]{0,200}")', html):
    if "download" in m.group(1).lower():
        print("   XDATA:", m.group(1)[:200])
for m in re.finditer(r'(wire:click="[^"]*")', html):
    if "download" in m.group(1).lower() or "unlock" in m.group(1).lower():
        print("   WIRE:", m.group(1)[:200])
print("ankergames:// occurrences:")
for m in re.finditer(r"ankergames://[^\s\"'<>]{1,80}", html):
    print("   ", m.group(0))

# 5) une fiche plus simple pour vérifier que le pattern est général
print("\n========== test 2e jeu ==========")
U2 = "https://ankergames.net/game/grand-theft-auto-v"
r2 = S.get(U2, timeout=30)
print(U2, r2.status_code, len(r2.text))
for k in ("downloadManager", "downloadUrl", "window.__", "/api/"):
    print("  ", k, "->", len(re.findall(re.escape(k), r2.text)))