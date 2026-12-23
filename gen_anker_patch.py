import io
import os

ROOT = os.path.dirname(os.path.abspath(__file__))
P = os.path.join(ROOT, "scripts", "scrape_catalog.py")

s = io.open(P, encoding="utf-8").read()
applied, skipped, failed = [], [], []


def sub(label, old, new):
    global s
    if old in s:
        s = s.replace(old, new, 1)
        applied.append(label)
    elif new in s:
        skipped.append(label)
    else:
        failed.append(label)


# A) .net en premier
sub(
    "tld-order",
    'ANKER_TLDS = ["https://ankergames.com", "https://ankergames.net", "https://ankergames.to"]',
    'ANKER_TLDS = ["https://ankergames.net", "https://ankergames.com", "https://ankergames.to"]',
)

# B) fonction sitemap + insertion avant discover_links
SITEMAP = '''def sitemap_links(base, f, log):
    out = []
    seen = set()
    for name in ("sitemap_index.xml", "sitemap.xml", "wp-sitemap.xml", "sitemap-index.xml"):
        r = f.get(base + "/" + name)
        if not r:
            continue
        locs = re.findall(r"<loc>\\s*([^<\\s]+)\\s*</loc>", r.text or "")
        if not locs:
            continue
        for loc in locs:
            loc = (loc.strip() or "").replace("&amp;", "&")
            if loc.endswith(".xml"):
                r2 = f.get(loc)
                if r2:
                    for x in re.findall(r"<loc>\\s*([^<\\s]+)\\s*</loc>", r2.text or ""):
                        x = x.strip().replace("&amp;", "&")
                        if x.endswith(".xml"):
                            continue
                        if SKIP_PATH.search(x) or x in seen:
                            continue
                        seen.add(x)
                        out.append(x)
            else:
                if SKIP_PATH.search(loc) or loc in seen:
                    continue
                seen.add(loc)
                out.append(loc)
        if out:
            log("SITEMAP %s %d" % (base, len(out)))
            break
    return out


def discover_links(base, f, pages, log):'''

sub(
    "sitemap-fn",
    "def discover_links(base, f, pages, log):",
    SITEMAP,
)

# C) fallback sitemap si la pagination ne renvoie rien
sub(
    "sitemap-fallback",
    '    log("DISCOVER %s %d" % (base, len(found)))\n    return found',
    '    if not found:\n        found = sitemap_links(base, f, log)\n    log("DISCOVER %s %d" % (base, len(found)))\n    return found',
)

# D) probe_anker : forcage + scoring
OLD_PROBE = '''def probe_anker(f, log):
    for base in ANKER_TLDS:
        r = f.get(base + "/")
        if r and "anker" in r.text.lower():
            log("ANKER_TLD " + base)
            return base
    return None'''

NEW_PROBE = '''def probe_anker(f, log, forced=""):
    if forced:
        base = forced.rstrip("/")
        log("ANKER_TLD " + base + " forced")
        return base
    best = None
    for base in ANKER_TLDS:
        r = f.get(base + "/")
        if not r:
            continue
        html = r.text or ""
        low = html.lower()
        if "anker" not in low:
            continue
        score = 0
        if "download" in low:
            score += 1
        if "game" in low:
            score += 1
        soup = BeautifulSoup(html, PARSER)
        if soup.select("h2 a, h3 a"):
            score += 2
        if best is None or score > best[0]:
            best = (score, base)
        if score >= 3:
            break
    if best:
        log("ANKER_TLD " + best[1])
        return best[1]
    return None'''

sub("probe-anker", OLD_PROBE, NEW_PROBE)

# E) flag --anker-tld
sub(
    "arg-anker-tld",
    '    ap.add_argument("--resume", action="store_true")',
    '    ap.add_argument("--resume", action="store_true")\n    ap.add_argument("--anker-tld", default="")',
)

# F) passage du flag au probe
sub(
    "call-probe",
    "        tld = probe_anker(f, log)",
    "        tld = probe_anker(f, log, args.anker_tld)",
)

# G) selecteurs de listing plus permissifs
NEW_LOOP = '''    anchors = soup.select("h2 a, h3 a, h1 a")
    if not anchors:
        anchors = soup.select("article a, .entry-title a, .post-title a, .game-title a, .card a")
    if not anchors:
        anchors = [x for x in soup.find_all("a", href=True) if len(x.get_text(" ", strip=True)) > 6]
    for a in anchors:'''

sub(
    "listing-fallback",
    '    for a in soup.select("h2 a, h3 a, h1 a"):',
    NEW_LOOP,
)

io.open(P, "w", encoding="utf-8", newline="\n").write(s)
print("applied:", applied)
print("skipped:", skipped)
print("failed :", failed)
print("ok" if not failed else "WARN: certains patches n'ont pas matche")