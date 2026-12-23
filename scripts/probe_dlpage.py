# -*- coding: utf-8 -*-
import requests, re, time, json, sys, random, os

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")

S = requests.Session()
S.headers.update({"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"})

def _throttle(r, delay):
    ra = r.headers.get("Retry-After")
    w = int(ra) if (ra and ra.isdigit()) else delay
    w = min(w, 240) + random.randint(2, 5)
    print(f"   -> attente {w}s")
    time.sleep(w)
    return min(int(delay * 1.5), 200)

def get(url, headers, tries=8, base=30):
    delay = base
    for i in range(tries):
        r = S.get(url, headers=headers, timeout=30)
        print(f"GET {url[:110]}... -> {r.status_code} ({len(r.content)}o) | cf={r.headers.get('cf-cache-status')}")
        if r.status_code == 200:
            return r
        if r.status_code in (429, 403, 503):
            delay = _throttle(r, delay)
            continue
        time.sleep(6)
    return None

H_DOC = {
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Upgrade-Insecure-Requests": "1",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-User": "?1",
}

U = "https://ankergames.net/game/grand-theft-auto-iii"
r = get(U + "?cb=" + str(random.randint(100000, 999999)), H_DOC)
if not r: sys.exit(1)
html = r.text

m = re.search(r'<meta\s+name="csrf-token"\s+content="([^"]+)"', html)
token = m.group(1) if m else ""
ids = re.findall(r"generateDownloadUrl\((\d+)\)", html)
did = ids[0] if ids else None
print("token:", token[:24], "| did:", did)
if not did:
    print("AUCUN download id"); sys.exit(1)

H_FETCH = {
    "Accept": "*/*",
    "Origin": "https://ankergames.net",
    "Referer": U,
    "Sec-Fetch-Site": "same-origin",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Dest": "empty",
    "sec-ch-ua": '"Chromium";v="120", "Google Chrome";v="120", "Not_A Brand";v="8"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "X-CSRF-TOKEN": token,
}
rp = S.post(f"https://ankergames.net/generate-download-url/{did}", headers=H_FETCH, json={}, timeout=30)
print("POST ->", rp.status_code, rp.text[:200])
dl_url = None
try:
    dl_url = rp.json().get("download_url")
except Exception:
    pass
if not dl_url:
    print("PAS de download_url"); sys.exit(1)

print("\n=== GET page download ===")
H_DL = dict(H_DOC)
H_DL["Referer"] = U
H_DL["Sec-Fetch-Site"] = "same-origin"
r2 = get(dl_url, H_DL)
if not r2:
    print("ECHEC page download"); sys.exit(1)

os.makedirs(r"scripts\out", exist_ok=True)
open(r"scripts\out\dlpage.html", "w", encoding="utf-8", newline="\n").write(r2.text)
print("SAVED scripts\\out\\dlpage.html", len(r2.text), "car.")

body = r2.text
t = re.search(r"<title[^>]*>(.*?)</title>", body, re.S)
print("title:", t.group(1).strip()[:120] if t else None)
h1 = re.search(r"<h1[^>]*>(.*?)</h1>", body, re.S)
print("h1:", re.sub(r"<[^>]+>", "", h1.group(1)).strip()[:120] if h1 else None)

print("\n--- mots-cles ---")
for kw in ["pixeldrain","gofile","mega.nz","mediafire","1fichier","krakenfiles",
           "workupload","rapidgator","ddownload","dropbox","send.now","bowfile",
           "hexupload","fikper","akirabox","fileditch","cloudflare","turnstile",
           "hcaptcha","recaptcha","challenge","verify","download","token","final",
           "window.__","fetch(","axios","/api/"]:
    n = len(re.findall(re.escape(kw), body, re.I))
    if n: print(f"  {kw}: {n}")

print("\n--- liens <a> interessants ---")
hrefs = re.findall(r'href="([^"]+)"', body)
br = [h for h in hrefs if re.search(
    r"pixel|gofile|mega|mediafire|1fichier|kraken|workupload|rapidgator|ddownload|"
    r"dropbox|send|bowfile|hexupload|fikper|akirabox|fileditch|/download|\.zip|\.rar|\.7z",
    h, re.I)]
for h in br[:30]: print("   ", h[:180])

print("\n--- scripts inline utiles ---")
for sc in re.findall(r"<script[^>]*>(.*?)</script>", body, re.S):
    if re.search(r"fetch\(|download|verify|challenge|token|/dl|api", sc, re.I) and len(sc) < 30000:
        print("----  script len", len(sc))
        for ln in sc.splitlines():
            if re.search(r"fetch\(|url|token|download|challenge|verify|api|post|get", ln, re.I):
                print("   |", ln.strip()[:200])

print("\n--- forms ---")
for f in re.findall(r"<form[^>]*>", body, re.I):
    print("   ", f[:250])

print("\n--- boutons ---")
for b in re.findall(r"<button[^>]*>", body, re.I)[:15]:
    print("   ", b[:250])