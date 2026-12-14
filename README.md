# Carrera Zeitnahme

Rundenzeiten für die Carrera-Bahn mit RFID: ifm DTE804 (oder LLRP-Reader), Raspberry Pi 3 und 7"-Touchdisplay.

- `app/` – Backend (Node.js), GUI-Server, Renn-Oberfläche `race.html`
- `pi-gen/stage-carrera/` – eigene pi-gen-Stage für das fertige SD-Karten-Image
- `.github/workflows/build-image.yml` – baut das Image auf GitHub Actions

## Image bauen

Der Workflow **Pi-Image bauen** startet bei jedem Push auf `app/` oder `pi-gen/`. Du kannst ihn auch von Hand starten: *Actions → Pi-Image bauen → Run workflow*.
Ein Lauf dauert etwa 1–2 Stunden. Danach liegt das Image unter dem Lauf als Artefakt `carrera-zeitnahme-image` (`.img.xz`).
Für eine dauerhafte Version: *Releases → Draft a new release*, Tag z. B. `v1.0` anlegen und veröffentlichen. Der Workflow baut dann das Image und hängt es an das Release an.

## Image aufspielen

Im Raspberry Pi Imager wählst du bei *Betriebssystem* „Eigenes Image“ und dann die `.img.xz`.
Unter *Einstellungen* kannst du WLAN eintragen, falls der Pi Internet braucht. Den Benutzer lässt du auf **pi**, sonst starten die Dienste nicht.

## Was das Image macht

| | |
|---|---|
| Basis | Raspberry Pi OS Lite (trixie, 64 Bit) |
| Benutzer / Passwort | `pi` / `carrera` (bitte ändern) |
| Hostname | `carrera` (SSH an) |
| LAN (eth0) | fest `192.168.0.50/24`, ohne Gateway. Reader: `192.168.0.79` |
| Dienste | `carrera-backend` (Port 8788), `carrera-gui` (Port 8789) |
| Display | Autologin auf tty1 → `cage` + Chromium im Vollbild auf `/race` |
| App | `/opt/carrera`, Einstellungen in `rfid_config.json` |

Pi und Reader verbindest du direkt per LAN-Kabel oder über einen Switch.
Von einem anderen Rechner im selben Netz erreichst du die Oberfläche unter `http://192.168.0.50:8789/race`, die alte Reader-GUI unter `http://192.168.0.50:8789/`.

Nützlich per SSH:

```bash
sudo systemctl restart carrera-backend carrera-gui
journalctl -u carrera-backend -f
sudo nmcli con mod carrera-eth0 ipv4.addresses 192.168.0.60/24 && sudo nmcli con up carrera-eth0
```

Bedienung der Oberfläche: siehe `app/README_PI.md`.
