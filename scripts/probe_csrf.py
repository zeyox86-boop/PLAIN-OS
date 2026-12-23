# -*- coding: utf-8 -*-
import requests, re, time, json, sys, random
from urllib.parse import unquote

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
S = requests.Session()
S.headers.update({
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Upgrade-Insecure-Requests": "1",
})

def get(url, tries=8, base=30):
    delay = base
    for i in range(tries):
        r = S.get(url, timeout=30)
        print(f"GET {url} -> {r.status_code} ({len(r.content)} o) | cf-cache={r.headers.get('cf-cache-status')}")
        if r.status_code == 200:
            return r
        if r.status_code in (429, 403, 503):
            ra = r.headers.get("Retry-After")
            w = int(ra) if (ra and ra.isdigit()) else delay
            w = min(w, 240) + random.randint(2, 5)
            print(f"   -> attente {w}s")
            time.sleep(w)
            delay = min(int(delay * 1.5), 200)
            continue
        time.sleep(6)
    return None

U = "https://ankergames.net/game/grand-theft-auto-iii"
print("### 1. GET page jeu (avec session)")
r = get(U)
if not r:
    print("ECHEC"); sys.exit(1)
html = r.text

print("Set-Cookie dans headers:", r.headers.get("Set-Cookie", "(aucun)")[:300])
print("Cookies session:", dict(S.cookies))
print("cf-cache-status:", r.headers.get("cf-cache-status"))
print("Age:", r.headers.get("Age"))

m = re.search(r'<meta\s+name="csrf-token"\s+content="([^"]+)"', html)
meta_token = m.group(1) if m else ""
print("meta csrf:", meta_token[:20], "...")

xsrf_cookie = S.cookies.get("XSRF-TOKEN")
print("XSRF-TOKEN cookie:", (xsrf_cookie or "(absent)")[:40])
laravel = S.cookies.get("laravel_session")
print("laravel_session cookie:", (laravel or "(absent)")[:40])
print("cookies totaux:", len(S.cookies))

ids = re.findall(r"generateDownloadUrl\((\d+)\)", html)
if not ids:
    print("aucun download id"); sys.exit(1)
did = ids[0]
api = f"https://ankergames.net/generate-download-url/{did}"

def try_post(label, headers, cookies_extra=None):
    print(f"\n### POST {label}")
    h = dict(headers)
    h.setdefault("Referer", U)
    h.setdefault("Origin", "https://ankergames.net")
    h.setdefault("Accept", "application/json")
    h.setdefault("X-Requested-With", "XMLHttpRequest")
    h.setdefault("Content-Type", "application/json")
    print("  headers:", {k: (v[:40] + "..." if len(v) > 45 else v) for k, v in h.items()})
    try:
        resp = S.post(api, headers=h, json={}, timeout=30)
    except Exception as e:
        print("  EXC:", e); return None
    print("  ->", resp.status_code, "len", len(resp.content))
    print("  body:", resp.text[:600])
    if resp.status_code == 200:
        try:
            j = resp.json()
            if j.get("success") and j.get("download_url"):
                return j["download_url"]
        except Exception:
            pass
    return None

# strat A : meta token en X-CSRF-TOKEN
dl = try_post("A: meta -> X-CSRF-TOKEN", {"X-CSRF-TOKEN": meta_token})

# strat B : XSRF-TOKEN cookie (URL-decode) -> X-XSRF-TOKEN
if not dl and xsrf_cookie:
    tok = unquote(xsrf_cookie)
    print("\ndecoded xsrf cookie:", tok[:60], "...")
    dl = try_post("B: cookie XSRF-TOKEN -> X-XSRF-TOKEN", {"X-XSRF-TOKEN": tok, "X-CSRF-TOKEN": meta_token})

# strat C : GET /csrf-token puis POST avec resultat
if not dl:
    print("\n### 2. GET /csrf-token")
    r2 = S.get("https://ankergames.net/csrf-token", headers={
        "Accept": "application/json", "X-Requested-With": "XMLHttpRequest",
        "Referer": U,
    }, timeout=30)
    print("  /csrf-token ->", r2.status_code, "len", len(r2.content))
    print("  body:", r2.text[:500])
    print("  cookies:", dict(S.cookies))
    fresh = ""
    try:
        j2 = r2.json()
        fresh = j2.get("token") or j2.get("csrf_token") or j2.get("csrf") or ""
        print("  parsed token:", fresh[:40])
    except Exception:
        pass
    if fresh:
        dl = try_post("C: /csrf-token -> X-CSRF-TOKEN", {"X-CSRF-TOKEN": fresh, "X-XSRF-TOKEN": fresh})
    # essaye aussi avec le cookie xsrf decode
    xsrf2 = S.cookies.get("XSRF-TOKEN")
    if not dl and xsrf2:
        dl = try_post("C2: xsrf cookie frais -> X-XSRF-TOKEN",
                      {"X-XSRF-TOKEN": unquote(xsrf2), "X-CSRF-TOKEN": unquote(xsrf2)})

# strat D : forcer un GET cache-bust avec cookie jar neuf
if not dl:
    print("\n### 3. GET page avec cache-bust + Accept HTML (session fraiche)")
    SS = requests.Session()
    SS.headers.update(S.headers)
    r3 = SS.get(U + "?_cb=" + str(random.randint(1000, 9999)), timeout=30)
    print("  ->", r3.status_code, "cf-cache:", r3.headers.get("cf-cache-status"), "age:", r3.headers.get("Age"))
    print("  cookies:", dict(SS.cookies))
    html3 = r3.text
    m3 = re.search(r'<meta\s+name="csrf-token"\s+content="([^"]+)"', html3)
    t3 = m3.group(1) if m3 else ""
    xsrf3 = SS.cookies.get("XSRF-TOKEN")
    if t3:
        print("  meta:", t3[:20])
        resp = SS.post(api, headers={
            "X-CSRF-TOKEN": t3, "Content-Type": "application/json",
            "Accept": "application/json", "Referer": U, "Origin": "https://ankergames.net",
            "X-Requested-With": "XMLHttpRequest",
        }, json={}, timeout=30)
        print("  POST ->", resp.status_code, "body:", resp.text[:500])
        try:
            j = resp.json()
            if j.get("download_url"):
                dl = j["download_url"]
        except Exception:
            pass

print("\n============== VERDICT ==============")
print("download_url:", dl if dl else "AUCUN")