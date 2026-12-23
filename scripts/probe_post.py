# -*- coding: utf-8 -*-
import requests, re, time, json, sys, random
from urllib.parse import unquote

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")

S = requests.Session()
S.headers.update({"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"})

def get_html(url, tries=8, base=30):
    delay = base
    h = {
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Upgrade-Insecure-Requests": "1",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-User": "?1",
    }
    for i in range(tries):
        r = S.get(url, headers=h, timeout=30)
        print(f"GET -> {r.status_code} | cf-cache={r.headers.get('cf-cache-status')} age={r.headers.get('Age')} | {len(r.content)}o")
        if r.status_code == 200:
            return r
        if r.status_code in (429, 403, 503):
            ra = r.headers.get("Retry-After")
            w = int(ra) if (ra and ra.isdigit()) else delay
            w = min(w, 240) + random.randint(2, 5)
            print(f"   attente {w}s")
            time.sleep(w)
            delay = min(int(delay * 1.5), 200)
            continue
        time.sleep(6)
    return None

U = "https://ankergames.net/game/grand-theft-auto-iii"
url = U + "?cb=" + str(random.randint(100000, 999999))
r = get_html(url)
if not r: sys.exit(1)
html = r.text

m = re.search(r'<meta\s+name="csrf-token"\s+content="([^"]+)"', html)
token = m.group(1) if m else ""
ids = re.findall(r"generateDownloadUrl\((\d+)\)", html)
did = ids[0] if ids else None
print("token:", token[:28], "... | did:", did)
print("cookies:", list(S.cookies.keys()))
xsrf = S.cookies.get("XSRF-TOKEN") or ""

api = f"https://ankergames.net/generate-download-url/{did}"

def post(label, extra=None, ref=None, use_session=True):
    h = {
        "Accept": "*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "Origin": "https://ankergames.net",
        "Referer": ref or url,
        "Sec-Fetch-Site": "same-origin",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Dest": "empty",
        "sec-ch-ua": '"Chromium";v="120", "Google Chrome";v="120", "Not_A Brand";v="8"',
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": '"Windows"',
        "X-CSRF-TOKEN": token,
    }
    if extra:
        h.update(extra)
    print(f"\n### POST {label}")
    print("   headers cles:", {k: (v[:50] + '...' if len(v) > 55 else v) for k, v in h.items()
                             if k in ("Accept","Referer","Sec-Fetch-Site","Sec-Fetch-Mode","Sec-Fetch-Dest","X-CSRF-TOKEN")})
    try:
        r = S.post(api, headers=h, json={}, timeout=30)
    except Exception as e:
        print("   EXC:", e); return None
    print(f"   -> {r.status_code} ({len(r.content)}o)")
    print("   body:", r.text[:350].replace("\n", " "))
    try:
        j = r.json()
        if j.get("success") and j.get("download_url"):
            return j["download_url"]
    except Exception:
        pass
    return None

dl = post("V1 fetch same-origin complet")
if not dl:
    dl = post("V2 sans Origin", extra={"Origin": ""})
if not dl:
    dl = post("V3 + X-XSRF-TOKEN", extra={"X-XSRF-TOKEN": unquote(xsrf) if xsrf else ""})
if not dl:
    dl = post("V4 Referer canonique (sans cb)", ref=U)
if not dl:
    print("\n### GET sur la route (si elle accepte GET)")
    rg = S.get(api, headers={
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Referer": url,
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "same-origin",
    }, timeout=30)
    print("   GET ->", rg.status_code, "| len", len(rg.content))
    print("   body:", rg.text[:400].replace("\n", " "))

print("\n============ VERDICT ============")
print("download_url:", dl or "AUCUN")