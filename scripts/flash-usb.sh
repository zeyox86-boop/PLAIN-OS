#!/usr/bin/env bash
# Écrit une image Plain OS sur une clé USB. Toutes les données de la cible
# seront détruites ; la persistance USB n'est pas prise en charge actuellement.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ISO="${1:-$ROOT/dist/Plain.iso}"
DEVICE="${2:-}"

case "$ISO" in
  /*) ;;
  *) ISO="$ROOT/$ISO" ;;
esac
if [ ! -f "$ISO" ]; then
  echo "ISO introuvable : $ISO" >&2
  exit 1
fi
if [ "$(id -u)" -ne 0 ]; then
  echo "Root requis : sudo $0 …" >&2
  exit 1
fi
if [ "$#" -gt 2 ]; then
  echo "Usage : sudo scripts/flash-usb.sh [ISO] [PÉRIPHÉRIQUE]" >&2
  echo "La persistance USB n'est pas implémentée." >&2
  exit 2
fi

if [ -z "$DEVICE" ]; then
  echo "Périphériques bloc détectés :"
  lsblk -o NAME,SIZE,TYPE,MOUNTPOINT,MODEL,TRAN | sed 's/^/  /'
  echo
  read -rp "Périphérique disque cible (ex. /dev/sdb) : " DEVICE
fi
if [ ! -b "$DEVICE" ]; then
  echo "$DEVICE n'est pas un périphérique bloc." >&2
  exit 1
fi
DEVICE="$(readlink -f -- "$DEVICE")"
TYPE="$(lsblk -dnro TYPE -- "$DEVICE" | head -n 1)"
if [ "$TYPE" != "disk" ]; then
  echo "Refus : $DEVICE est de type '$TYPE', pas un disque entier." >&2
  echo "Utilisez le périphérique parent (ex. /dev/sdb, pas /dev/sdb1)." >&2
  exit 1
fi

NAME="$(basename "$DEVICE")"
REMOVABLE="$(cat "/sys/block/$NAME/removable" 2>/dev/null || echo 0)"
if [ "$REMOVABLE" != "1" ] && [ "${I_UNDERSTAND:-}" != "1" ]; then
  echo "Refus : $DEVICE n'est pas marqué amovible." >&2
  echo "Forçage dangereux : sudo env I_UNDERSTAND=1 $0 $ISO $DEVICE" >&2
  exit 1
fi

ROOT_SOURCE="$(findmnt --evaluate -nro SOURCE / 2>/dev/null || true)"
if [ -n "$ROOT_SOURCE" ] && { [ "$ROOT_SOURCE" = "$DEVICE" ] ||
  lsblk -snpo NAME -- "$ROOT_SOURCE" 2>/dev/null | grep -Fxq "$DEVICE"; }; then
  echo "Refus : $DEVICE contient le système de fichiers racine en cours d'utilisation." >&2
  exit 1
fi

ISO_SIZE="$(stat -c '%s' "$ISO")"
DEVICE_SIZE="$(blockdev --getsize64 "$DEVICE")"
if [ "$DEVICE_SIZE" -lt "$ISO_SIZE" ]; then
  echo "Clé trop petite : $DEVICE_SIZE octets disponibles, ISO de $ISO_SIZE octets." >&2
  exit 1
fi

echo "==> Image : $ISO ($ISO_SIZE octets)"
echo "==> Cible : $DEVICE"
echo "ATTENTION : toutes les partitions et données de cette cible seront effacées."
read -rp "Tapez le nom du périphérique ($NAME) pour confirmer : " REPLY
if [ "$REPLY" != "$NAME" ]; then
  echo "Annulé." >&2
  exit 1
fi

while IFS= read -r part; do
  [ "$part" = "$DEVICE" ] && continue
  while IFS= read -r mountpoint; do
    [ -z "$mountpoint" ] && continue
    echo "Démontage de $mountpoint…"
    umount -- "$mountpoint"
  done < <(findmnt -rn --source "$part" --output TARGET 2>/dev/null || true)
done < <(lsblk -lnpo NAME -- "$DEVICE")

echo "Écriture en cours… (ne retirez pas la clé)"
dd if="$ISO" of="$DEVICE" bs=4M status=progress conv=fsync
blockdev --flushbufs "$DEVICE"
sync

echo
echo "Écriture terminée. La persistance n'est pas configurée : les changements"
echo "faits pendant une session live seront perdus au prochain démarrage."
echo "Configurez le BIOS/UEFI pour démarrer sur cette clé USB."
