#!/bin/bash
# Startet die Renn-Oberfläche im Vollbild (Wayland-Kiosk mit cage)
until curl -sf http://localhost:8789/race >/dev/null; do sleep 1; done
exec cage -d -- chromium \
  --kiosk --noerrdialogs --disable-infobars --no-first-run \
  --ozone-platform=wayland --password-store=basic \
  --autoplay-policy=no-user-gesture-required \
  --disable-features=Translate --disable-session-crashed-bubble \
  --check-for-update-interval=31536000 \
  --user-data-dir="$HOME/.config/carrera-chromium" \
  http://localhost:8789/race
