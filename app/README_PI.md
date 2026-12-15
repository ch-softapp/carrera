# Carrera Zeitnahme – Raspberry Pi 3 + 7"-Display

Renn-Oberfläche für den ifm DTE804 (oder LLRP-Reader) an der Carrera-Bahn.

## Installation (Raspberry Pi OS mit Desktop)

```bash
sudo apt update
sudo apt install -y nodejs npm chromium-browser
# Ordner auf den Pi kopieren, z. B. nach ~/carrera
cd ~/carrera
chmod +x start_pi.sh
./start_pi.sh
```

`node-portable` (Windows) wird auf dem Pi nicht gebraucht. Das Modul `ws` liegt bei und ist reines JavaScript.

**Pi und Reader müssen im selben Netz sein.** Der DTE804 hat 192.168.0.79. Gib dem Pi z. B. 192.168.0.50 (LAN-Kabel direkt oder über einen Switch).

## Autostart

Starte `start_pi.sh` nach dem Login automatisch:

- **X11 / LXDE:** Datei `~/.config/autostart/carrera.desktop` anlegen:
  ```
  [Desktop Entry]
  Type=Application
  Name=Carrera
  Exec=/home/pi/carrera/start_pi.sh
  ```
- **Wayland (labwc, neueres Pi OS):** In `~/.config/labwc/autostart` folgende Zeile eintragen:
  `/home/pi/carrera/start_pi.sh &`

Bildschirmschoner abschalten: `sudo raspi-config` → Display Options → Screen Blanking → Aus.

## Bedienung

1. Unter **⚙ Technik** prüfen: Reader-IP, Abfrage-Intervall (Start mit 20 ms), dann *Reader verbinden*. Unten laufen die Rohlesungen mit RSSI mit.
2. Fahrerzahl 1–4 einstellen. Zum Ändern des Namens antippen.
3. **Chip anlernen:** Antippen und das Auto einmal unter der Antenne durchschieben.
4. Modus wählen:
   - **Feste Runden:** Wer zuerst N Runden hat, gewinnt.
   - **Meiste Runden:** Zeitrennen, gewertet wird die Rundenzahl.
   - **Schnellste Runde:** Zeitrennen, gewertet wird die Bestzeit.
5. **Min. Rundenzeit:** Kürzere Durchfahrten werden ignoriert, z. B. eine Doppel-Erkennung.
6. **Aufstellung vor Ziellinie:** Die erste Durchfahrt startet die Zeitnahme. *Hinter Ziellinie:* Die 1. Runde zählt ab dem Startsignal.
7. START → Countdown mit Ampel.

Nach der Zielflagge (Rundenzahl erreicht oder Zeit abgelaufen) beendet jeder Fahrer mit seiner nächsten Durchfahrt das Rennen. Nach 30 s wird gewertet, wie es steht, falls ein Auto liegen geblieben ist.

Ein **Antippen der Fahrerzeile** oder die Tasten **1–4** zählen eine Runde von Hand, falls der Reader ein Auto verpasst. Das geht auch ohne Reader, als Test.

## Während des Rennens

- Die Fahrer sind nach Platz sortiert. Wer führt, steht oben mit goldenem Rahmen und „FÜHRT“.
- Lila zeigt die schnellste Runde des Rennens, grün eine neue persönliche Bestzeit.
- Oben rechts sind die Zielflagge und Abbrechen. Abbrechen funktioniert nur, wenn man den Knopf gedrückt hält.

## Modi

- **Training:** Freies Fahren ohne Ende, sortiert nach Bestzeit. Mit der Zielflagge beendest du es.
- **Feste Runden**, **Meiste Runden** (Zeitrennen), **Schnellste Runde** (Zeitrennen).

## Pause / Gelbe Flagge

Mit dem Pause-Knopf oben (oder der Taste P) bleiben Uhr und Rundenzeiten stehen. Durchfahrten zählen dann nicht. Zum Weiterfahren aufs Display tippen.

## Verpasste Runden

Ist eine Runde etwa doppelt so lang wie sonst, erscheint „RUNDE VERPASST? +1“. Antippen teilt die lange Runde in zwei geschätzte Runden. In der Rundenliste sind sie mit ~ markiert und zählen nicht als Bestzeit.

## Fehlstart

Unter *Fehlstart*: **aus**, **markieren** (Plakette im Rennen und im Ergebnis) oder **Neustart** (Countdown beginnt neu). Ein Fehlstart wird erkannt, wenn ein Auto während des Countdowns durch die Antenne fährt. Autos, die nur unter der Antenne stehen, lösen nichts aus.

## Fahrer

Den Namen eines Platzes antippen: einen gespeicherten Fahrer wählen, einen neuen anlegen oder als Gast fahren. Fahrer behalten ihre Bestzeit und die Zahl ihrer Rennen. Die Chips gehören zum Platz (zum Auto), nicht zum Fahrer.

## Letzte Rennen

Auf dem Startbildschirm unter **Letzte Rennen**. Die Rennen liegen auf dem Pi in `/opt/carrera/data` (die letzten 200). Antippen öffnet die Ergebnistabelle, und ein Antippen eines Fahrers dort zeigt alle seine Runden.

Vom Handy oder PC im selben Netz: `http://192.168.0.50:8789/race`. Dort gibt es auch den CSV-Export für Excel (`/api/history.csv`).

## Sendeleistung des Readers

Unter **Technik → Reader-Einstellungen (Leistung)** öffnet sich die Weboberfläche des DTE804. Dort stellst du die Sendeleistung ein.

## Technik

- **Reader suchen:** Durchsucht das Netz des Pi (je Adresse ein /24-Netz) nach Geräten mit Port 33000 (ifm TCP/IP) oder 5084 (LLRP). Ein Tipp auf einen Treffer übernimmt die Adresse und verbindet.
- **Pi-Adresse (LAN):** Feste Adresse wie `192.168.0.60/24` eintragen oder auf automatisch (DHCP) stellen. Der Pi muss im selben Netz sein wie der Reader. Ändert die NetworkManager-Verbindung `carrera-eth0`.
- **Netzwerk prüfen:** Prüft LAN-Kabel, IP-Adresse, ob der Reader antwortet und ob Internet da ist. Bei Fehlern steht ein Hinweis dabei.
- **Software-Update:** Holt die neueste Version von GitHub (`ch-softapp/carrera`, Branch `main`) und startet neu. Das braucht Internet, z. B. über WLAN. Einstellungen, Fahrer und Rennen bleiben erhalten.

## Zeitmessung

Das Backend schickt jede einzelne Lesung samt RSSI an die Oberfläche (`type: 'read'`). Diese fasst die Lesungen eines Chips zu einer Durchfahrt zusammen. Eine Durchfahrt endet, wenn länger als die eingestellte *Lücke* keine Lesung kam. Als Zeitpunkt zählt die Lesung mit dem **stärksten Signal**, dann steht das Auto direkt unter der Antenne.

Rechts oben siehst du nach jeder Durchfahrt, wie oft der Chip dabei gelesen wurde (z. B. „· 8×“). Bei 3 Lesungen oder mehr pro Durchfahrt ist die Messung brauchbar. Wenn es weniger sind: Poll-Intervall senken oder Leistung bzw. Abstand der Antenne anpassen.

Geändert gegenüber v2.0: `rfid_backend.js` sendet die Rohlesungen (`read`) und beim Verbinden den Status. Der Windows-Inbox-Pfad wird auf Linux ersetzt. `rfid_gui_server.js` liefert `/race` aus. Die alte Oberfläche läuft weiter unter `/`.
