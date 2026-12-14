# RFID Reader Multi-Protocol v2.0

## 🎯 Neue Features

### 1. **Multi-Protokoll Support**
Das System unterstützt jetzt mehrere RFID-Reader-Typen und Protokolle:

#### **ifm DTE804** (TCP Proprietär)
- Polling-basiert mit einstellbarem Intervall (10-1000ms)
- Race Mode für schnelle Tag-Erfassung (Standard: 50ms = 20x/Sek)
- Optimiert für CH-Timing Rennsoftware
- Port: 33000

#### **Impinj Speedway R420** (LLRP)
- Event-basiertes System (kein Polling nötig)
- LLRP 1.1 Standard-Protokoll
- Real-time Tag-Meldungen
- Port: 5084

#### **Generic LLRP Reader**
- Kompatibel mit allen LLRP 1.1 Standard-Readern
- Zebra, Alien, ThingMagic, etc.
- Port: 5084

### 2. **Korrekte Position der Transponder-Nummer**
✅ **BEHOBEN:** Die Einstellung "Position im String" funktioniert jetzt korrekt!

**Vorher:** Es wurden immer die ersten 3-4 Zeichen genommen
**Jetzt:** Die Position wird korrekt verwendet

**Beispiel:**
- UID: `E0040150259`
- Position: `5`
- Extrahieren: `4` Zeichen
- Ergebnis: `0150` (Zeichen 5-8)
- Als Chip-ID: `150` (nach Konvertierung zu Dezimal)

### 3. **Chip-Validierung**
Neue Funktion zur Filterung von Transponder-Tags:

**Einstellungen:**
- **Aktivieren/Deaktivieren:** Per Checkbox
- **Position:** Ab welcher Stelle geprüft wird
- **Länge:** Wie viele Zeichen geprüft werden
- **Wert:** Erwarteter Wert

**Beispiel:**
```
Position: 2
Länge: 4
Wert: 0150

✅ Akzeptiert: E0040150259 (Position 2-5 = "0401")
✅ Akzeptiert: XX0150XXXXXX
❌ Abgelehnt: E0041234567
❌ Abgelehnt: XX9999XXXXXX
```

Nur Chips mit dem richtigen Wert an der richtigen Position werden akzeptiert!

### 4. **Reader-Profile System**
Neue Datei: `reader_profiles.json`

Enthält vordefinierte Konfigurationen für verschiedene Reader-Typen:
- Default-Ports
- Protokoll-Einstellungen
- Feature-Flags (Polling, Real-time, etc.)
- LLRP-spezifische Parameter

### 5. **Verbesserte GUI**
- **Reader-Typ Dropdown:** Einfache Auswahl des Reader-Modells
- **Automatische Port-Anpassung:** Port wird automatisch gesetzt
- **Dynamische Performance-Einstellungen:** UI passt sich an Reader-Typ an
- **LLRP Badge:** Zeigt an wenn LLRP-Protokoll aktiv ist
- **Polling-Hinweise:** Nur bei polling-basierten Readern sichtbar

## 📁 Neue Dateien

### `llrp_protocol.js`
LLRP 1.1 Protocol Handler
- Message Encoding/Decoding
- ROSpec Management
- Tag Report Parsing
- Keepalive Handling
- Event-basierte Architektur

### `reader_profiles.json`
Reader-Konfigurationen
- ifm DTE804 Profil
- Impinj R420 Profil  
- Generic LLRP Profil
- Erweiterbar für weitere Reader-Typen

## 🔧 Technische Änderungen

### Backend (`rfid_backend.js`)
- Multi-Protokoll Verbindungs-Manager
- `connectTCP()` für ifm DTE804
- `connectLLRP()` für LLRP-Reader
- Unified Tag-Processing Pipeline
- Protocol-agnostic Debouncing
- Automatische Protokoll-Erkennung

### Frontend (`rfid_gui.html`)
- Reader-Typ Selektor
- Dynamische Performance-Settings
- Profile-aware Configuration
- LLRP/TCP Mode Indication
- Adaptive UI-Elements

## 🚀 Verwendung

### ifm DTE804 (bisherig)
```javascript
Reader-Typ: ifm DTE804
IP: 192.168.0.79
Port: 33000
Polling: 50ms
```

### Impinj R420 (neu)
```javascript
Reader-Typ: Impinj Speedway R420
IP: 192.168.0.100
Port: 5084
Kein Polling (event-basiert)
```

### Chip-Validierung (neu)
```javascript
Validierung: ✓ Aktiviert
Position: 2
Länge: 4  
Wert: 0150

→ Nur Chips mit "0150" an Position 2-5 werden akzeptiert
```

## 📊 Konfiguration gespeichert

Die Konfiguration wird automatisch in `rfid_config.json` gespeichert und enthält jetzt:
- `readerType`: Gewählter Reader-Typ
- `protocol`: tcp oder llrp (automatisch)
- `ip`: Reader IP-Adresse
- `port`: Reader Port
- `uidPosition`: Korrekte Start-Position ✅
- `uidExtract`: Anzahl zu extrahierender Zeichen
- `validationEnabled`: Chip-Validierung ein/aus ✅
- `validationPosition`: Validierungs-Position ✅
- `validationLength`: Validierungs-Länge ✅
- `validationValue`: Erwarteter Wert ✅
- Alle weiteren Einstellungen

## 🐛 Behobene Fehler

1. ✅ **Position im String funktioniert nicht**
   - `.substr()` → `.substring()` korrigiert
   - Position wird jetzt als Startpunkt verwendet
   - Logging zeigt extrahierte Zeichen
   
2. ✅ **Keine Chip-Validierung**
   - Neue Validierungs-Logik implementiert
   - Konfigurierbar über GUI
   - Wird vor Tag-Verarbeitung geprüft

## 🔄 Kompatibilität

- ✅ Abwärtskompatibel mit bestehenden ifm DTE804 Installationen
- ✅ Bestehende Konfigurationen werden automatisch migriert
- ✅ Inbox-Ordner und Dateiformat unverändert
- ✅ CH-Timing Rennsoftware Integration weiterhin funktionsfähig

## ⚙️ Installation

Keine zusätzlichen Dependencies erforderlich - alles enthalten!

```bash
npm install ws  # Falls noch nicht installiert
node rfid_backend.js
```

## 📝 Hinweise

### LLRP Reader
- LLRP Reader melden Tags automatisch (event-basiert)
- Kein Polling erforderlich
- Geringere CPU-Last
- Schnellere Response-Zeit

### TCP Reader (ifm DTE804)
- Polling-basiert
- Einstellbares Intervall für optimale Performance
- Race Mode für Echtzeit-Erfassung
- Bewährte Stabilität

### Performance
- **Race Mode (TCP):** 50ms = 20 Abfragen/Sekunde
- **LLRP:** Event-basiert = Instant Notification
- **Debounce:** Standard 3000ms (3 Sekunden)

## 🎉 Ready to Race!

Das System ist jetzt bereit für verschiedene RFID-Reader-Typen und bietet maximale Flexibilität bei gleichzeitiger Stabilität!
