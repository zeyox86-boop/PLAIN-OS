import os, subprocess, sys

ROOT = r"C:\Users\jimme\PLAIN-OS"
os.chdir(ROOT)

LEGIT = {
    '.gitignore', 'README.md', 'LICENSE',
    'gen_scripts.py', 'gen_scripts_v2.py', 'gen_anker_patch.py',
    'main.js', 'preload.js', 'scrape.py',
    'package.json', 'package-lock.json',
    'cleanup_junk.py',
}
GOOD_EXTS = {'py', 'js', 'json', 'md', 'txt', 'yml', 'yaml',
             'html', 'css', 'lock', 'gitignore', 'cfg', 'ini'}

# 1. working tree propre ? (on ignore le script lui-meme)
st = subprocess.check_output(['git', 'status', '--porcelain'], text=True,
                             encoding='utf-8', errors='replace').splitlines()
st = [l for l in st if 'cleanup_junk.py' not in l]
if st:
    print("Working tree sale — commit/stash d'abord.")
    for l in st:
        print("  ", l)
    sys.exit(1)

# 2. inventaire fichiers trackes au root
out = subprocess.check_output(['git', 'ls-files'], text=True,
                              encoding='utf-8', errors='replace')
tracked_root = [l for l in out.splitlines() if l and '/' not in l]

def is_junk(name):
    if name in LEGIT:
        return False
    ext = name.rsplit('.', 1)[-1].lower() if '.' in name else ''
    return ext not in GOOD_EXTS

junk = sorted([n for n in tracked_root if is_junk(n)])

if not junk:
    print("Rien a nettoyer — root deja propre.")
    sys.exit(0)

# 3. liste ce qui va partir
print("Fichiers poubelle a supprimer (%d):" % len(junk))
for j in junk:
    print("   ", repr(j))

# 4. suppression
for j in junk:
    try:
        os.remove(j)
    except FileNotFoundError:
        pass

# 5. commit
subprocess.check_call(['git', 'add', '-A'])
subprocess.check_call(['git', 'commit', '-m',
                       'cleanup: remove PowerShell here-string junk at repo root'])
print("\nCommit fait.")

# 6. push — fast-forward, sinon force-with-lease
r = subprocess.run(['git', 'push', 'origin', 'main'],
                   capture_output=True, text=True)
if r.returncode == 0:
    print("Push OK.")
    print(r.stdout.strip())
elif 'rejected' in (r.stderr or '').lower() or 'non-fast-forward' in (r.stderr or '').lower():
    print("Push rejete — tentative --force-with-lease...")
    r2 = subprocess.run(['git', 'push', '--force-with-lease', 'origin', 'main'],
                        capture_output=True, text=True)
    if r2.returncode == 0:
        print("Force-with-lease OK.")
        print(r2.stdout.strip())
    else:
        print("Echec force-with-lease:")
        print(r2.stderr)
        sys.exit(1)
else:
    print("Echec push:")
    print(r.stderr)
    sys.exit(1)

print("\nDone.")