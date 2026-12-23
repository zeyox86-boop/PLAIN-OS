#!/bin/sh
# Hook live-build exécuté dans le chroot final de Plain OS.
# Installe Electron, configure le compte kiosque et démarre Plain via startx.
set -eu

APP_DIR=/opt/plain-os/app
PLAIN_ROOT=/opt/plain-os
ELECTRON_DIR=/opt/electron

printf '%s\n' 'Plain OS : configuration du système live…'

# ------------------------------------------------------------------ Electron
if [ ! -x "$ELECTRON_DIR/electron" ] && ! command -v electron >/dev/null 2>&1; then
  mkdir -p "$ELECTRON_DIR"
  if [ -f "$PLAIN_ROOT/electron-input.zip" ]; then
    echo 'Plain OS : extraction de l’archive Electron fournie dans l’image…'
    unzip -q "$PLAIN_ROOT/electron-input.zip" -d "$ELECTRON_DIR"
    rm -f "$PLAIN_ROOT/electron-input.zip"
  else
    ELECTRON_VERSION="${PLAIN_OS_ELECTRON_VERSION:-}"
    if [ -z "$ELECTRON_VERSION" ] && [ -r "$PLAIN_ROOT/electron-version" ]; then
      ELECTRON_VERSION="$(cat "$PLAIN_ROOT/electron-version")"
    fi
    ELECTRON_VERSION="${ELECTRON_VERSION:-45.7.0}"
    ELECTRON_URL="https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/electron-v${ELECTRON_VERSION}-linux-x64.zip"
    echo "Plain OS : téléchargement d’Electron ${ELECTRON_VERSION}…"
    curl -fsSL "$ELECTRON_URL" -o /tmp/plain-electron.zip
    unzip -q /tmp/plain-electron.zip -d "$ELECTRON_DIR"
    rm -f /tmp/plain-electron.zip
  fi
fi

if [ -x "$ELECTRON_DIR/electron" ]; then
  ELECTRON_BIN="$ELECTRON_DIR/electron"
elif command -v electron >/dev/null 2>&1; then
  ELECTRON_BIN="$(command -v electron)"
else
  echo 'Plain OS : aucun binaire Electron trouvé.' >&2
  exit 1
fi

if [ ! -f "$APP_DIR/package.json" ]; then
  echo "Plain OS : $APP_DIR est absent (l’application n’a pas été copiée)." >&2
  exit 1
fi

# ----------------------------------------------------------------- utilisateur
if ! id plain >/dev/null 2>&1; then
  useradd -m -s /bin/bash plain
fi
usermod -aG audio,video,input,netdev,plugdev,users plain
echo 'plain:plain' | chpasswd

# Les actions d’alimentation autorisées passent par un petit wrapper fermé.
cat > /usr/local/sbin/plain-os-power <<'EOF'
#!/bin/sh
case "${1:-}" in
  poweroff) exec /usr/bin/systemctl poweroff ;;
  reboot) exec /usr/bin/systemctl reboot ;;
  *) echo 'Action interdite' >&2; exit 2 ;;
esac
EOF
chmod 755 /usr/local/sbin/plain-os-power
cat > /etc/sudoers.d/plain <<'EOF'
plain ALL=(root) NOPASSWD: /usr/local/sbin/plain-os-power poweroff, /usr/local/sbin/plain-os-power reboot
EOF
chmod 440 /etc/sudoers.d/plain

# ------------------------------------------------------------------- lanceur
cat > /usr/bin/plain-os-launch <<EOF
#!/bin/bash
export PLAIN_OS_LIVE=1
export PLAIN_OS_DATA_DIR=/home/plain/.plain-os
cd /opt/plain-os/app
exec "$ELECTRON_BIN" "$APP_DIR" --no-sandbox --disable-dev-shm-usage
EOF
chmod 755 /usr/bin/plain-os-launch

# --------------------------------------------------------------- auto-login
mkdir -p /etc/systemd/system/getty@tty1.service.d
cat > /etc/systemd/system/getty@tty1.service.d/autologin.conf <<'EOF'
[Service]
ExecStart=
ExecStart=-/sbin/agetty --autologin plain --noclear %I $TERM
EOF

cat > /home/plain/.bash_profile <<'EOF'
# Plain OS démarre automatiquement sur tty1.
if [ "$(tty 2>/dev/null)" = "/dev/tty1" ]; then
  exec startx /usr/bin/plain-os-launch -- -nolisten tcp
fi
EOF
chown plain:plain /home/plain/.bash_profile

# --------------------------------------------------------------------- locale
grep -q '^fr_FR.UTF-8 UTF-8' /etc/locale.gen || echo 'fr_FR.UTF-8 UTF-8' >> /etc/locale.gen
locale-gen || true
echo 'Europe/Paris' > /etc/timezone
ln -sf /usr/share/zoneinfo/Europe/Paris /etc/localtime
echo 'LANG=fr_FR.UTF-8' > /etc/default/locale
echo plain-os > /etc/hostname

# NetworkManager gère le Wi-Fi sans environnement de bureau.
systemctl enable NetworkManager.service

# ---------------------------------------------------------------------- données
mkdir -p /home/plain/.plain-os /home/plain/Games
chown -R plain:plain /home/plain/.plain-os /home/plain/Games

echo "Plain OS : hook terminé (Electron : $ELECTRON_BIN)."
