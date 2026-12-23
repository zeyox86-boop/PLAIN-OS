#!/usr/bin/env bash
# Démarre Plain.iso dans QEMU. Le démarrage réel de l'ISO doit être vérifié
# dans une VM graphique ; le mode headless ne permet pas de voir Electron.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ISO="$ROOT/dist/Plain.iso"
HEADLESS=0
UEFI=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --nographic | --headless) HEADLESS=1 ;;
    --uefi) UEFI=1 ;;
    -h | --help)
      cat <<'EOF'
Usage : scripts/test-vm.sh [ISO] [--nographic] [--uefi]
  ISO          chemin vers l'image (défaut : dist/Plain.iso)
  --nographic  démarrer sans fenêtre ; l'interface graphique ne sera pas visible
  --uefi       démarrer avec OVMF/UEFI (BIOS par défaut)
EOF
      exit 0
      ;;
    -* ) echo "Option inconnue : $1" >&2; exit 2 ;;
    * ) ISO="$1" ;;
  esac
  shift
done

case "$ISO" in
  /*) ;;
  *) ISO="$ROOT/$ISO" ;;
esac
if [ ! -f "$ISO" ]; then
  echo "ISO introuvable : $ISO (lancer d'abord scripts/build-iso.sh)" >&2
  exit 1
fi
if ! command -v qemu-system-x86_64 >/dev/null 2>&1; then
  echo "QEMU est requis : apt install qemu-system-x86 qemu-utils" >&2
  exit 1
fi

KVM=()
if [ -e /dev/kvm ]; then
  KVM=(-enable-kvm)
else
  echo "KVM absent : QEMU utilisera l'émulation logicielle, plus lente."
fi

FIRMWARE=()
if [ "$UEFI" -eq 1 ]; then
  OVMF=""
  for candidate in /usr/share/OVMF/OVMF_CODE_4M.fd /usr/share/OVMF/OVMF_CODE.fd /usr/share/ovmf/OVMF.fd; do
    if [ -f "$candidate" ]; then OVMF="$candidate"; break; fi
  done
  if [ -z "$OVMF" ]; then
    echo "Firmware OVMF introuvable : installez le paquet ovmf." >&2
    exit 1
  fi
  FIRMWARE=(-bios "$OVMF")
fi

COMMON=(-m "${MEM:-4096}" -smp 2 "${KVM[@]}" "${FIRMWARE[@]}" -cdrom "$ISO" -boot d -no-reboot)
if [ "$HEADLESS" -eq 1 ] || [ -z "${DISPLAY:-}" ]; then
  echo "Mode headless : la fenêtre et l'interface Plain ne seront pas visibles. Ctrl+C pour arrêter."
  exec qemu-system-x86_64 "${COMMON[@]}" -display none -serial mon:stdio
else
  exec qemu-system-x86_64 "${COMMON[@]}" -display gtk
fi
