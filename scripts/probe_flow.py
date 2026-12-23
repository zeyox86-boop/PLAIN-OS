# -*- coding: utf-8 -*-
import requests, re, time, json, os, sys, random

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
S = requests.Session()
S.headers.update({
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Upgrade-Insecure-Requests": "1",
})

def get(url, tries=10, base=30):
    delay = base
    for i in range(tries):
        r = S.get(url, timeout=30)
        print(f"GET {url} -> {r.status_code} ({len(r.content)} o)")
        if r.status_code == 200:
            return r
        if r.status_code in (429, 403, 503):
            ra = r.headers.get("Retry-After")
            wait = int(ra) if (ra and ra.isdigit()) else delay
            wait = min(wait, 300) + random.randint(2, 5)
            print(f"   -> attente {wait}s")
            time.sleep(wait)
            delay = min(int(delay * 1.5), 240)
            continue
        time.sleep(8)
    return None

U = "https://ankergames.net/game/grand-theft-auto-iii"
r = get(U)
if not r:
    print("ECHEC page jeu"); sys.exit(1)
html = r.text

csrf = re.search(r'<meta\s+name="csrf-token"\s+content="([^"]+)"', html)
csrf = csrf.group(1) if csrf else ""
print("csrf:", csrf[:16], "...")

ids = re.findall(r"generateDownloadUrl\((\d+)\)", html)
print("download ids:", ids[:10])
if not ids:
    print("AUCUN download id"); sys.exit(1)

did = ids[0]
api = f"https://ankergames.net/generate-download-url/{did}"
print("\nPOST", api)
resp = S.post(api, headers={
    "X-CSRF-TOKEN": csrf,
    "Content-Type": "application/json",
    "Accept": "application/json",
    "Referer": U,
    "X-Requested-With": "XMLHttpRequest",
}, json={}, timeout=30)
print("status:", resp.status_code, "len:", len(resp.content))
print("body:", resp.text[:1200])

j = None
try:
    j = resp.json()
except Exception:
    print("(pas de json)")

if j and j.get("download_url"):
    dl = j["download_url"]
    print("\nDOWNLOAD_URL:", dl)
    time.sleep(4)
    r2 = get(dl)
    if r2:
        os.makedirs(r"scripts\out", exist_ok=True)
        open(r"scripts\out\dlpage.html", "w", encoding="utf-8", newline="\n").write(r2.text)
        print("SAVED scripts\\out\\dlpage.html", len(r2.text), "car.")
        body = r2.text
        print("\n--- mots-cles ---")
        for kw in ["pixeldrain","gofile","mega.nz","mediafire","1fichier","krakenfiles",
                   "workupload","rapidgator","ddownload","dropbox","send.now","bowfile",
                   "hexupload","fikper","akirabox","fileditch","turnstile","hcaptcha",
                   "recaptcha","challenge","verify","generateDownloadUrl","window.__",
                   "/download/","download_url","downloadUrl"]:
            n = len(re.findall(re.escape(kw), body, re.I))
            if n:
                print(f"  {kw}: {n}")
        hrefs = re.findall(r'href="([^"]+)"', body)
        interesting = [h for h in hrefs if re.search(
            r"pixel|gofile|mega|mediafire|1fichier|kraken|workupload|rapidgator|"
            r"ddownload|dropbox|send|bowfile|hexupload|fikper|akirabox|fileditch|"
            r"/download|/dl", h, re.I)]
        print("\n--- hrefs interessants ---")
        for h in interesting[:25]:
            print("   ", h[:180])
        print("\n--- h1 / title ---")
        m = re.search(r"<h1[^>]*>(.*?)</h1>", body, re.S)
        print("  h1:", re.sub(r"<[^>]+>", "", m.group(1)).strip()[:120] if m else None)
        t = re.search(r"<title[^>]*>(.*?)</title>", body, re.S)
        print("  title:", t.group(1).strip()[:120] if t else None)
else:
    print("\nPAS de download_url dans la reponse")