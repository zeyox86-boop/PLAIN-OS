# -*- coding: utf-8 -*-
import re, json

path = r"scripts\out\dlpage.html"
html = open(path, encoding="utf-8").read()
print("FICHIER:", path, "|", len(html), "car.")

print("\n===== 1. csrf =====")
m = re.search(r'<meta\s+name="csrf-token"\s+content="([^"]+)"', html)
print("   ", m.group(1)[:30] if m else None)

print("\n===== 2. window.__ blobs =====")
for m in re.finditer(r"window\.(__[A-Za-z0-9_]+)\s*=\s*", html):
    print("-", m.group(1), "at", m.start())
    print("   ", html[m.end():m.end() + 300].replace("\n", " ")[:280])

print("\n===== 3. fetch() calls =====")
for m in re.finditer(r"fetch\(\s*[`'\"]([^`'\"]+)", html):
    print("   fetch:", m.group(1)[:180])
    seg = html[max(0, m.start() - 120):m.start() + 260].replace("\n", " ")
    print("      ", seg[:380])

print("\n===== 4. Turnstile config =====")
for m in re.finditer(r"turnstile[^;]{0,260}", html):
    seg = m.group(0)
    if re.search(r"sitekey|siteKey|action|render|execute|widget", seg, re.I):
        print("   ", seg[:250].replace("\n", " "))
print("\n   sitekey litteraux :")
for m in re.finditer(r"""(?:sitekey|siteKey|data-sitekey)\s*[=:]\s*["']([^"']+)["']""", html):
    print("   ", m.group(0)[:160])

print("\n===== 5. Alpine x-data =====")
for m in re.finditer(r'x-data="([^"]+)"', html):
    if "download" in m.group(1).lower() or "reveal" in m.group(1).lower():
        print("   ", m.group(1)[:200])

print("\n===== 6. routes internes =====")
seen = set()
for m in re.finditer(r'''["'`](/(?:download|api|reveal|final|verify|resolve)[^"'`\s]{0,90})["'`]''', html):
    u = m.group(1)
    if u not in seen:
        seen.add(u); print("   ", u)

print("\n===== 7. data-* attributs =====")
for m in re.finditer(r'data-(?:url|href|file|link|download|token|id|game|reveal)="([^"]+)"', html):
    print("   ", m.group(0)[:200])

print("\n===== 8. scripts utiles (fetch/post) =====")
for i, sc in enumerate(re.findall(r"<script[^>]*>(.*?)</script>", html, re.S)):
    if len(sc) < 30000 and re.search(r"fetch\(|download|reveal|verify", sc, re.I) and "turnstile" not in sc.lower()[:3000]:
        lines = [ln.strip() for ln in sc.splitlines()
                 if re.search(r"fetch\(|url|download|post|token|endpoint|reveal|final", ln, re.I)]
        if lines:
            print(f"--- script {i} ({len(sc)} car) ---")
            for ln in lines[:30]:
                print("   ", ln[:220])

print("\n===== 9. elements caches dans le HTML =====")
for kw in ["revealDownload", "reveal(", "finalUrl", "final_url", "downloadUrl",
           "download_link", "fileUrl", "file_url", "mirror", "hosts", "links"]:
    n = len(re.findall(re.escape(kw), html, re.I))
    if n: print(f"   {kw}: {n}")

print("\nFIN")