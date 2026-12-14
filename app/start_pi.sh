#!/bin/bash
# Carrera Zeitnahme auf dem Raspberry Pi starten
# Backend (Reader) + GUI-Server + Chromium im Kiosk-Modus auf /race
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js fehlt. Installieren mit:  sudo apt install -y nodejs npm"
  exit 1
fi
[ -d node_modules/ws ] || npm install ws

# Alte Instanzen dieser Zeitnahme beenden
pkill -f "node rfid_backend.js" 2>/dev/null
pkill -f "node rfid_gui_server.js" 2>/dev/null
sleep 1

node rfid_backend.js 8788 > backend.out 2>&1 &
node rfid_gui_server.js 8789 8788 > gui.out 2>&1 &
sleep 3

# Bildschirmschoner aus (wirkt nur unter X11)
xset s off 2>/dev/null; xset -dpms 2>/dev/null; xset s noblank 2>/dev/null

BROWSER=$(command -v chromium-browser || command -v chromium)
if [ -z "$BROWSER" ]; then
  echo "Chromium fehlt. Installieren mit:  sudo apt install -y chromium-browser"
  echo "Oberfläche läuft trotzdem unter http://localhost:8789/race"
  wait
  exit 0
fi

"$BROWSER" --kiosk --noerrdialogs --disable-infobars --no-first-run \
  --disable-session-crashed-bubble --password-store=basic \
  --autoplay-policy=no-user-gesture-required \
  http://localhost:8789/race
