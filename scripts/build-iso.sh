#!/usr/bin/env bash
# Construit dist/Plain.iso (Debian live + interface Plain OS).
# Prérequis : live-build, root, accès à deb.debian.org et github.com.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [ "$(id -u)" -ne 0 ]; then
  echo "La construction d'ISO demande root : sudo $0" >&2
  exit 1
fi
if ! command -v lb >/dev/null 2>&1; then
  echo "live-build est requis : apt install live-build" >&2
  exit 1
fi

ELECTRON_ZIP="${PLAIN_OS_ELECTRON_ZIP:-}"
if [ -n "$ELECTRON_ZIP" ]; then
  case "$ELECTRON_ZIP" in
    /*) ;;
    *) ELECTRON_ZIP="$ROOT/$ELECTRON_ZIP" ;;
  esac
  if [ ! -f "$ELECTRON_ZIP" ]; then
    echo "Archive Electron introuvable : $ELECTRON_ZIP" >&2
    exit 1
  fi
fi

if [ -d build/chroot ] || [ -d build/binary ] || [ -d build/cache ] || \
   [ -d build/staging ] || [ -d build/bootstrap ]; then
  echo "== Nettoyage des étapes précédentes =="
  ( cd build && ./auto/clean )
fi

echo "== Préparation des fichiers Plain OS =="
INCLUDES="$ROOT/build/config/includes.chroot"
PLAIN_ROOT="$INCLUDES/opt/plain-os"
rm -rf "$PLAIN_ROOT"
mkdir -p "$PLAIN_ROOT/app" "$PLAIN_ROOT/catalog" "$PLAIN_ROOT/brand"
cp -a plain-os/. "$PLAIN_ROOT/app/"
rm -rf "$PLAIN_ROOT/app/node_modules"
cp -a catalog/. "$PLAIN_ROOT/catalog/"
cp -a brand/. "$PLAIN_ROOT/brand/"
# Un seul fichier de marque canonique pour l'ISO.
cp brand/logo-mark.png "$PLAIN_ROOT/app/renderer/assets/logo-mark.png"

if [ -n "$ELECTRON_ZIP" ]; then
  cp "$ELECTRON_ZIP" "$PLAIN_ROOT/electron-input.zip"
fi
if [ -n "${PLAIN_OS_ELECTRON_VERSION:-}" ]; then
  printf '%s\n' "$PLAIN_OS_ELECTRON_VERSION" > "$PLAIN_ROOT/electron-version"
fi

echo "== Configuration live-build =="
( cd build && ./auto/config )

echo "== Construction (20 à 60 min selon la machine) =="
( cd build && lb build )

mapfile -t ISO_FILES < <(find "$ROOT/build/binary" -maxdepth 1 -type f -name '*.iso' -print | sort)
if [ "${#ISO_FILES[@]}" -eq 0 ]; then
  echo "Aucune ISO produite dans build/binary/." >&2
  exit 1
fi

mkdir -p "$ROOT/dist"
cp "${ISO_FILES[0]}" "$ROOT/dist/Plain.iso"
echo
echo "ISO produite : $ROOT/dist/Plain.iso"
echo "Test VM      : scripts/test-vm.sh"
echo "Copie USB    : sudo scripts/flash-usb.sh dist/Plain.iso"
