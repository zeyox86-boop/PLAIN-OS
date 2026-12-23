# -*- coding: utf-8 -*-
import re, json, sys, os

path = sys.argv[1] if len(sys.argv) > 1 else r"scripts\out\grand-theft-auto-iii.html"
html = open(path, encoding="utf-8").read()
print("FICHIER:", path, "|", len(html), "caracteres")

print("\n===== 1. LD+JSON (metadonnees du jeu) =====")
for m in re.finditer(r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>', html, re.S):
    raw = m.group(1).strip()
    try:
        d = json.loads(raw)
    except Exception:
        print("   (blob non-json)", raw[:300]); continue
    items = d if isinstance(d, list) else [d]
    for it in items:
        if it.get("@type") == "VideoGame":
            print("   name:", it.get("name"))
            print("   desc:", (it.get("description") or "")[:200])
            print("   genre:", it.get("genre"))
            print("   datePublished:", it.get("datePublished"))
            ag = it.get("aggregateRating"); print("   rating:", ag)
            off = it.get("offers"); print("   offers:", str(off)[:200])
            print("   developer:", it.get("author") or it.get("creator"))
            print("   keys:", list(it.keys()))

print("\n===== 2. window.__ blobs =====")
for m in re.finditer(r"window\.(__[A-Za-z0-9_]+)\s*=\s*", html):
    name = m.group(1)
    chunk = html[m.end():m.end() + 600].replace("\n", " ")
    print(f"--- {name} (pos {m.start()}) ---")
    print("   ", chunk[:500])

print("\n===== 3. downloadUrl context =====")
for m in re.finditer(r"download(?:Url|_url)", html, re.I):
    print("   ...", html[max(0, m.start() - 250):m.start() + 350].replace("\n", " "), "...")

print("\n===== 4. script downloadManager =====")
dm = None
for s in re.findall(r"<script[^>]*>(.*?)</script>", html, re.S):
    if "downloadManager" in s:
        dm = s; break
if dm:
    out = r"scripts\out\downloadManager.txt"
    open(out, "w", encoding="utf-8", newline="\n").write(dm)
    print("   taille:", len(dm), "->", out)
    for ln in dm.splitlines():
        if re.search(r"fetch|\.url|/api|route\(|endpoint|token|csrf|axios|post\(|get\(|downloadUrl", ln, re.I):
            print("   |", ln.strip()[:220])
else:
    print("   PAS TROUVE")

print("\n===== 5. index.js / app.js (bundles a lire pour l'API) =====")
for m in re.finditer(r'<script[^>]*src="([^"]+)"', html):
    src = m.group(1)
    if src.endswith(".js"):
        print("   ", src[:160])

print("\n===== 6. x-data / wire:click download =====")
for m in re.finditer(r'(x-data="[^"]{0,300}")', html):
    if "download" in m.group(1).lower():
        print("   XDATA:", m.group(1)[:250])
for m in re.finditer(r'(wire:click="[^"]{0,120}")', html):
    if "download" in m.group(1).lower() or "unlock" in m.group(1).lower():
        print("   WIRE:", m.group(1)[:200])

print("\n===== 7. ankergames:// et routes internes =====")
seen = set()
for m in re.finditer(r"ankergames://[^\s\"'<>]{1,90}", html):
    if m.group(0) not in seen:
        seen.add(m.group(0)); print("   ", m.group(0))
print("   routes /api/ internes:")
for m in re.finditer(r"/api/[A-Za-z0-9_\-/]+", html):
    if m.group(0) not in seen:
        seen.add(m.group(0)); print("   ", m.group(0))

print("\n===== 8. csrf / livewire =====")
for k in ("csrf-token", "livewire", "wire:snapshot", "wire:id"):
    n = len(re.findall(re.escape(k), html, re.I))
    print(f"   {k} -> {n}")
print("\nFIN")