# -*- coding: utf-8 -*-
import requests, time, os, sys, random

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
S = requests.Session()
S.headers.update({
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Upgrade-Insecure-Requests": "1",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-User": "?1",
})

def fetch(url, out_path, max_tries=12):
    delay = 45
    for i in range(max_tries):
        try:
            r = S.get(url, timeout=30)
        except Exception as e:
            print("EXC:", e)
            time.sleep(20)
            continue
        print(f"[{i+1}/{max_tries}] {url} -> {r.status_code} ({len(r.content)} o)")
        if r.status_code == 200:
            os.makedirs(os.path.dirname(out_path), exist_ok=True)
            with open(out_path, "w", encoding="utf-8", newline="\n") as f:
                f.write(r.text)
            print("SAVED", out_path, len(r.text), "caracteres")
            return True
        if r.status_code in (429, 403, 503):
            ra = r.headers.get("Retry-After")
            wait = int(ra) if (ra and ra.isdigit()) else delay
            wait = min(wait, 300) + random.randint(0, 5)
            print(f"   -> 429/403 : j attends {wait}s (Retry-After={ra})")
            time.sleep(wait)
            delay = min(int(delay * 1.5), 240)
            continue
        print("   -> status inattendu, stop")
        return False
    return False

if __name__ == "__main__":
    url = sys.argv[1] if len(sys.argv) > 1 else "https://ankergames.net/game/grand-theft-auto-iii"
    slug = url.rstrip("/").split("/")[-1]
    out = os.path.join("scripts", "out", slug + ".html")
    ok = fetch(url, out)
    print("RESULTAT:", "OK" if ok else "ECHEC")