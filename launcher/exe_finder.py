"""Pick the main executable of a game (Hydra's searchGameExe heuristic).

Rules:
    - Skip re-distributables, uninstallers, crash handlers, setup
    - Prefer exact slug match on exe stem (strongest signal)
    - Prefer shallower depth (main exe lives near game root)
    - Prefer bigger file (> 40 MB is likely the engine binary)
    - Penalize names containing "launcher" / "start"
"""
import re
from pathlib import Path
from typing import Optional

SKIP_RE = re.compile(
    r"unins|vcredist|vc_redist|dxsetup|dxwebsetup|redist|"
    r"easyanticheat|eac_|battleye|beclient|"
    r"crashhandler|crashpad|crashreporter|ue4prereq|ue5prereq|"
    r"steam_api_|^install|^setup|^activate",
    re.IGNORECASE,
)
LAUNCHER_HINTS = ("launcher", "start", "play")


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def find_exe(game_dir: Path, game_title: str) -> Optional[Path]:
    if not game_dir.exists():
        return None
    candidates = []
    for p in game_dir.rglob("*.exe"):
        try:
            if p.stat().st_size < 100 * 1024:
                continue
        except Exception:
            continue
        if SKIP_RE.search(p.stem):
            continue
        candidates.append(p)
    if not candidates:
        return None

    target = _norm(game_title)
    scored = []
    for c in candidates:
        n = _norm(c.stem)
        score = 0
        if target and n == target:
            score += 200
        elif target and target in n:
            score += 60
        elif target and n in target:
            score += 40
        depth = len(c.relative_to(game_dir).parts)
        score += max(0, 25 - depth * 8)
        try:
            mb = c.stat().st_size / (1024 * 1024)
            if mb > 100:
                score += 40
            elif mb > 40:
                score += 30
            elif mb > 10:
                score += 20
        except Exception:
            pass
        if any(k in c.stem.lower() for k in LAUNCHER_HINTS):
            score -= 15
        scored.append((score, c))

    scored.sort(key=lambda t: (-t[0], str(t[1])))
    return scored[0][1]
