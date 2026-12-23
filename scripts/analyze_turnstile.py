# -*- coding: utf-8 -*-
import re, json, html as H

html = open(r"scripts\out\dlpage.html", encoding="utf-8").read()
print("len html:", len(html))

print("\n===== 1. contexte autour de download-file =====")
for m in re.finditer(r"download-file/([a-f0-9]+)", html):
    start = max(0, m.start() - 500)
    end = min(len(html), m.end() + 500)
    seg = html[start:end]
    seg = re.sub(r"\s+", " ", seg)
    print("--- hit at", m.start(), "hash:", m.group(1))
    print("   ", seg[:1000])
    print()

print("\n===== 2. toutes les occurrences de downloadPage =====")
for m in re.finditer(r"downloadPage\(", html):
    start = max(0, m.start() - 200)
    end = min(len(html), m.end() + 400)
    seg = re.sub(r"\s+", " ", html[start:end])
    print("--- at", m.start())
    print("   ", seg[:600])
    print()

print("\n===== 3. x-data contenant downloadPage =====")
for m in re.finditer(r'x-data="([^"]*)"', html):
    v = H.unescape(m.group(1))
    if "download" in v.lower():
        print("---- x-data at", m.start(), "len", len(v))
        print("   ", v[:1500])
        print()

print("\n===== 4. definition de downloadPage (dans un script) =====")
defs = []
for m in re.finditer(r"function\s+downloadPage\s*\(", html):
    start = m.start()
    end = min(len(html), start + 3000)
    seg = html[start:end]
    defs.append(seg)
for s in defs[:3]:
    print("---- function downloadPage ----")
    print(s[:2000])

print("\n===== 5. Alpine.data downloadPage =====")
for m in re.finditer(r"Alpine\.data\(\s*['\"]([^'\"]+)['\"]", html):
    if "down" in m.group(1).lower():
        start = m.start()
        end = min(len(html), start + 3500)
        seg = html[start:end]
        print("---- Alpine.data", m.group(1), "----")
        print(seg[:2500])

print("\n===== 6. token Turnstile (comment il est envoye) =====")
kws = ["turnstileToken", "turnstile-token", "X-Turnstile", "cf-turnstile-response",
       "turnstile_response", "Trunstile", "getToken", "solveTurnstile", "cf_chl",
       "response-token", "challengeToken"]
for kw in kws:
    n = len(re.findall(re.escape(kw), html, re.I))
    if n: print(f"   {kw}: {n}")

for m in re.finditer(r"turnstile", html, re.I):
    start = max(0, m.start() - 250)
    end = min(len(html), m.end() + 250)
    seg = re.sub(r"\s+", " ", html[start:end])
    if re.search(r"header|body|fetch|post|json|token|execute|verify", seg, re.I):
        print("--- ctx:", seg[:500])

print("\n===== 7. toutes les routes /download-file /download /api =====")
seen = set()
for m in re.finditer(r'["\'`](/(?:download-file|download|api|verify|check)[^"\'`\s]{0,100})["\'`]', html):
    u = m.group(1)
    if u not in seen:
        seen.add(u); print("   ", u)

print("\nFIN")