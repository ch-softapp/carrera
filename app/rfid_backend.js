/* RFID Backend Server - Multi-Protocol
 * Unterstützt: ifm DTE804 (Proprietär) & LLRP (Impinj R420, etc.)
 * WebSocket-Server für die GUI
 * Optimiert für Rennsoftware mit variablen Protokollen
 */

const net = require('net');
const fs = require('fs');
const path = require('path');
const http = require('http');
const LLRPReader = require('./llrp_protocol.js');

// Prüfe ob ws-Modul verfügbar ist
let WebSocket;
try {
  WebSocket = require('ws');
} catch (e) {
  console.log('=====================================');
  console.log('FEHLER: ws-Modul nicht gefunden!');
  console.log('=====================================');
  console.log('Bitte installiere das Modul:');
  console.log('  npm install ws');
  console.log('=====================================');
  process.exit(1);
}

const PORT = process.argv[2] || 8788;
const ROOT_DIR = process.cwd();
const INBOX_DIR = path.join(ROOT_DIR, 'inbox');
const LOG_FILE = path.join(ROOT_DIR, 'rfid_backend.log');
const CONFIG_FILE = path.join(ROOT_DIR, 'rfid_config.json');
const PROFILES_FILE = path.join(ROOT_DIR, 'reader_profiles.json');
const MAX_LOG_SIZE = 200 * 1024; // 200 KB

// Reader Profile laden
let readerProfiles = {};
try {
  if (fs.existsSync(PROFILES_FILE)) {
    const data = fs.readFileSync(PROFILES_FILE, 'utf-8');
    readerProfiles = JSON.parse(data).profiles;
  }
} catch (e) {
  console.log('⚠ Reader-Profile konnten nicht geladen werden:', e.message);
}

// Inbox-Ordner erstellen
try { fs.mkdirSync(INBOX_DIR, { recursive: true }); } catch {}

// Log-Datei auf 200 KB begrenzen
function checkLogSize() {
  try {
    if (!fs.existsSync(LOG_FILE)) return;
    const stats = fs.statSync(LOG_FILE);
    if (stats.size > MAX_LOG_SIZE) {
      // Behalte nur die letzten 100 KB
      const keep = Math.floor(MAX_LOG_SIZE / 2);
      const content = fs.readFileSync(LOG_FILE, 'utf-8');
      const trimmed = content.slice(-keep);
      fs.writeFileSync(LOG_FILE, '=== Log gekürzt ===\n' + trimmed, 'utf-8');
    }
  } catch {}
}

// Logging
function logLine() {
  checkLogSize();
  const line = '[' + new Date().toISOString() + '] ' + Array.from(arguments).join(' ') + '\n';
  try { fs.appendFileSync(LOG_FILE, line); } catch {}
  console.log.apply(console, arguments);
}

// Konfiguration laden
function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const data = fs.readFileSync(CONFIG_FILE, 'utf-8');
      const saved = JSON.parse(data);
      logLine('✓ Konfiguration geladen aus', CONFIG_FILE);
      return saved;
    }
  } catch (e) {
    logLine('⚠ Fehler beim Laden der Konfiguration:', e.message);
  }
  return null;
}

// Konfiguration speichern
function saveConfig() {
  try {
    const data = JSON.stringify(readerConfig, null, 2);
    fs.writeFileSync(CONFIG_FILE, data, 'utf-8');
    logLine('✓ Konfiguration gespeichert');
  } catch (e) {
    logLine('⚠ Fehler beim Speichern der Konfiguration:', e.message);
  }
}

logLine('=====================================');
logLine('RFID Backend Server wird gestartet...');
logLine('Port:', PORT);
logLine('Inbox:', INBOX_DIR);
logLine('=====================================');

// HTTP-Server für WebSocket
const httpServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('RFID Backend Server running\n');
});

httpServer.on('error', (err) => {
  logLine('=====================================');
  logLine('HTTP SERVER FEHLER:', err.message);
  logLine('=====================================');
  
  if (err.code === 'EADDRINUSE') {
    logLine('Port', PORT, 'ist bereits belegt!');
    logLine('Bitte wähle einen anderen Port oder beende das andere Programm.');
  }
  
  process.exit(1);
});

// WebSocket-Server
const wss = new WebSocket.Server({ server: httpServer });
let guiClients = new Set();

wss.on('connection', (ws) => {
  guiClients.add(ws);
  logLine('✓ GUI verbunden');
  
  // Sende aktuelle Konfiguration und Reader-Profile an GUI
  ws.send(JSON.stringify({
    type: 'config',
    config: readerConfig,
    profiles: readerProfiles
  }));

  // Aktuellen Verbindungsstatus mitschicken (Renn-UI verbindet sonst selbst)
  ws.send(JSON.stringify({
    type: 'status',
    connected: !!((readerClient && readerClient.writable) || llrpReader),
    message: (readerClient || llrpReader) ? 'Reader verbunden' : 'Reader nicht verbunden'
  }));
  
  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);
      handleGuiMessage(ws, data);
    } catch (e) {
      logLine('✗ Fehler beim Parsen der GUI-Nachricht:', e.message);
    }
  });
  
  ws.on('close', () => {
    guiClients.delete(ws);
    logLine('GUI getrennt');
  });
  
  ws.on('error', (err) => {
    logLine('✗ WebSocket Fehler:', err.message);
  });
});

// Nachricht an alle GUI-Clients senden
function broadcastToGui(data) {
  const message = JSON.stringify(data);
  for (const client of guiClients) {
    if (client.readyState === WebSocket.OPEN) {
      try {
        client.send(message);
      } catch (e) {
        logLine('✗ Fehler beim Senden an GUI:', e.message);
      }
    }
  }
}

// RFID Reader Verbindung
let readerClient = null;
let llrpReader = null;
let cmdPollingInterval = null;
let readerBuffer = '';
let readerConfig = {
  ip: '192.168.0.79',
  port: 33000,
  readerType: 'ifm_dte804', // NEU: Reader-Typ
  protocol: 'tcp', // NEU: tcp oder llrp
  format: 'decimal',
  chipLength: 3,
  uidPosition: 0,
  uidExtract: 4,
  inboxPath: INBOX_DIR,
  cmdMode: true,
  pollInterval: 50,
  debounceTime: 3000,
  validationEnabled: false,
  validationPosition: 0,
  validationLength: 0,
  validationValue: ''
};

// Gespeicherte Konfiguration laden
const savedConfig = loadConfig();
if (savedConfig) {
  readerConfig = { ...readerConfig, ...savedConfig };
  logLine('→ Verwende gespeicherte Einstellungen');
}

// Windows-Pfad aus alter Konfiguration auf Linux/Pi abfangen
if (process.platform !== 'win32' && /^[A-Za-z]:\\/.test(readerConfig.inboxPath || '')) {
  readerConfig.inboxPath = INBOX_DIR;
  logLine('→ Windows-Inbox-Pfad ersetzt durch', INBOX_DIR);
}

// Debounce-Tracking: chipId -> letzter Timestamp
let lastTagTimestamps = new Map();

// Debounce-Map alle 60 Sekunden aufräumen (löscht alte Einträge)
setInterval(() => {
  const now = Date.now();
  const maxAge = readerConfig.debounceTime * 2; // Doppelte Debounce-Zeit
  let cleaned = 0;
  
  for (const [chipId, timestamp] of lastTagTimestamps.entries()) {
    if (now - timestamp > maxAge) {
      lastTagTimestamps.delete(chipId);
      cleaned++;
    }
  }
  
  if (cleaned > 0) {
    logLine('🧹 Debounce-Map aufgeräumt:', cleaned, 'alte Einträge gelöscht,', lastTagTimestamps.size, 'aktiv');
  }
}, 60000); // Jede Minute

// GUI-Nachrichten verarbeiten
function handleGuiMessage(ws, data) {
  logLine('GUI Nachricht:', data.type);
  
  if (data.type === 'scan_network') {
    logLine('Starte Netzwerk-Scan...');
    performNetworkScan(ws);
    
  } else if (data.type === 'connect') {
    readerConfig.ip = data.config.readerIp || readerConfig.ip;
    readerConfig.port = parseInt(data.config.readerPort) || readerConfig.port;
    readerConfig.readerType = data.config.readerType || readerConfig.readerType;
    readerConfig.format = data.config.format || readerConfig.format;
    readerConfig.chipLength = parseInt(data.config.chipLength) || readerConfig.chipLength;
    readerConfig.uidPosition = parseInt(data.config.uidPosition) || readerConfig.uidPosition;
    readerConfig.uidExtract = parseInt(data.config.uidExtract) || readerConfig.uidExtract;
    readerConfig.inboxPath = path.resolve(data.config.inboxPath || INBOX_DIR);
    if (process.platform !== 'win32' && /^[A-Za-z]:\\/.test(data.config.inboxPath || '')) {
      readerConfig.inboxPath = INBOX_DIR;
    }
    readerConfig.pollInterval = parseInt(data.config.pollInterval) || readerConfig.pollInterval;
    readerConfig.debounceTime = parseInt(data.config.debounceTime) || readerConfig.debounceTime;
    
    // Validierungs-Parameter
    readerConfig.validationEnabled = data.config.validationEnabled || false;
    readerConfig.validationPosition = parseInt(data.config.validationPosition) || 0;
    readerConfig.validationLength = parseInt(data.config.validationLength) || 0;
    readerConfig.validationValue = data.config.validationValue || '';
    
    // Protokoll aus Reader-Profil ermitteln
    const profile = readerProfiles[readerConfig.readerType];
    if (profile) {
      readerConfig.protocol = profile.protocol;
      readerConfig.cmdMode = profile.features.cmdMode;
    }
    
    // Einstellungen speichern
    saveConfig();
    
    logLine('Konfiguration aktualisiert:');
    logLine('  Reader Typ:', readerConfig.readerType, '(' + (profile ? profile.name : 'Unbekannt') + ')');
    logLine('  Protokoll:', readerConfig.protocol);
    logLine('  Reader IP:', readerConfig.ip);
    logLine('  Reader Port:', readerConfig.port);
    logLine('  Format:', readerConfig.format);
    logLine('  Chip-Länge:', readerConfig.chipLength);
    logLine('  UID Position:', readerConfig.uidPosition);
    logLine('  UID Extrahieren:', readerConfig.uidExtract);
    logLine('  Inbox:', readerConfig.inboxPath);
    logLine('  Polling:', readerConfig.pollInterval, 'ms');
    logLine('  Debounce:', readerConfig.debounceTime, 'ms');
    if (readerConfig.validationEnabled) {
      logLine('  Validierung: Position', readerConfig.validationPosition, 
              'Länge', readerConfig.validationLength, 
              'Wert:', readerConfig.validationValue);
    }
    
    connectToReader();
    
    ws.send(JSON.stringify({
      type: 'status',
      connected: true,
      message: 'Verbinde zum Reader...'
    }));
  } else if (data.type === 'disconnect') {
    disconnectFromReader();
    ws.send(JSON.stringify({
      type: 'status',
      connected: false,
      message: 'Getrennt'
    }));
  }
}

// Netzwerk-Scan durchführen
async function performNetworkScan(ws) {
  const COMMON_PORTS = [33000, 2112, 4001, 4002];
  const SCAN_TIMEOUT = 1000;
  
  const commonIPs = [
    '192.168.0.79', '192.168.0.1', '192.168.0.100',
    '192.168.1.1', '192.168.1.100',
    '10.0.0.1', '10.0.0.100',
    '172.16.0.1', '172.16.0.100'
  ];
  
  logLine('Quick-Scan: Teste', commonIPs.length, 'bekannte IPs...');
  
  const foundDevices = [];
  let scanned = 0;
  const total = commonIPs.length;
  
  for (const ip of commonIPs) {
    for (const port of COMMON_PORTS) {
      const result = await testConnection(ip, port, SCAN_TIMEOUT);
      if (result.status === 'open') {
        logLine('✓ Gerät gefunden:', ip, 'Port', port);
        
        const existing = foundDevices.find(d => d.host === ip);
        if (existing) {
          existing.ports.push({ port, status: 'open' });
        } else {
          foundDevices.push({
            host: ip,
            ports: [{ port, status: 'open' }]
          });
        }
      }
    }
    
    scanned++;
    const percent = Math.round((scanned / total) * 100);
    
    ws.send(JSON.stringify({
      type: 'scan_progress',
      scanned,
      total,
      percent
    }));
  }
  
  logLine('Scan abgeschlossen. Gefundene Geräte:', foundDevices.length);
  
  ws.send(JSON.stringify({
    type: 'scan_result',
    devices: foundDevices
  }));
}

// Teste TCP-Verbindung
function testConnection(host, port, timeout = 1000) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port, timeout });
    
    socket.on('connect', () => {
      socket.destroy();
      resolve({ host, port, status: 'open' });
    });
    
    socket.on('timeout', () => {
      socket.destroy();
      resolve({ host, port, status: 'timeout' });
    });
    
    socket.on('error', () => {
      resolve({ host, port, status: 'closed' });
    });
  });
}

// Zum RFID Reader verbinden
function connectToReader() {
  // Cleanup vorheriger Verbindungen
  if (readerClient || llrpReader) {
    disconnectFromReader();
  }
  
  readerBuffer = '';
  
  logLine('→ Verbinde zu Reader:', readerConfig.ip + ':' + readerConfig.port);
  logLine('  Typ:', readerConfig.readerType);
  logLine('  Protokoll:', readerConfig.protocol);
  
  if (readerConfig.protocol === 'llrp') {
    connectLLRP();
  } else {
    connectTCP();
  }
}

// TCP-Verbindung (ifm DTE804)
function connectTCP() {
  logLine('  Modus: DTE804 mit', readerConfig.pollInterval, 'ms Polling (Race Mode)');
  
  readerClient = net.createConnection({
    host: readerConfig.ip,
    port: readerConfig.port
  }, () => {
    logLine('✓ Verbunden mit Reader (TCP)');
    broadcastToGui({
      type: 'status',
      connected: true,
      message: 'Verbunden - Konfiguriere Reader...'
    });
    
    // WICHTIG: Reader erst konfigurieren, dann Polling starten
    setTimeout(() => {
      configureReader();
    }, 2000);
  });
  
  readerClient.on('data', (data) => {
    handleReaderData(data);
  });
  
  readerClient.on('end', () => {
    logLine('✗ Reader-Verbindung getrennt');
    stopCmdPolling();
    broadcastToGui({
      type: 'status',
      connected: false,
      message: 'Reader getrennt'
    });
    readerClient = null;
  });
  
  readerClient.on('error', (err) => {
    logLine('✗ Reader-Fehler:', err.message);
    logLine('  Code:', err.code);
    
    if (err.code === 'ECONNREFUSED') {
      logLine('  → Reader nicht erreichbar oder Port falsch');
    } else if (err.code === 'ETIMEDOUT') {
      logLine('  → Timeout - Reader antwortet nicht');
    } else if (err.code === 'EHOSTUNREACH') {
      logLine('  → Host nicht erreichbar - IP falsch?');
    }
    
    stopCmdPolling();
    broadcastToGui({
      type: 'status',
      connected: false,
      message: 'Fehler: ' + err.message
    });
    readerClient = null;
    
    setTimeout(() => {
      if (!readerClient) {
        logLine('⟳ Versuche Reconnect...');
        connectToReader();
      }
    }, 5000);
  });
}

// LLRP-Verbindung (Impinj R420, etc.)
function connectLLRP() {
  logLine('  Modus: LLRP (Event-basiert, kein Polling)');
  
  const socket = net.createConnection({
    host: readerConfig.ip,
    port: readerConfig.port
  }, () => {
    logLine('✓ TCP-Verbindung hergestellt (LLRP)');
    
    // LLRP Reader Instanz erstellen
    llrpReader = new LLRPReader(readerConfig);
    
    // Event-Handler
    llrpReader.on('ready', () => {
      logLine('✓ LLRP Reader bereit - empfängt Tags');
      broadcastToGui({
        type: 'status',
        connected: true,
        message: 'LLRP Reader bereit'
      });
    });
    
    llrpReader.on('tags', (tags) => {
      logLine('🏁 LLRP TAGS:', tags.length);
      
      for (const tag of tags) {
        logLine('  📍 EPC:', tag.epc, 'RSSI:', tag.rssi, 'dBm');
        
        const chipId = parseChipId(tag.epc);
        if (chipId) {
          // RACE: jede Rohlesung mit RSSI und Zeit an die Renn-UI (vor Debounce)
          broadcastToGui({ type: 'read', chipId: chipId, uid: tag.epc, rssi: parseFloat(tag.rssi), t: Date.now() });

          // DEBOUNCE
          const now = Date.now();
          const lastTimestamp = lastTagTimestamps.get(chipId);
          
          if (lastTimestamp && (now - lastTimestamp) < readerConfig.debounceTime) {
            const remaining = Math.ceil((readerConfig.debounceTime - (now - lastTimestamp)) / 1000);
            logLine('  ⏭️  Tag', chipId, 'ignoriert (Debounce:', remaining, 's verbleibend)');
            continue;
          }
          
          lastTagTimestamps.set(chipId, now);
          logLine('  ✓ Chip-ID:', chipId, '→ DATEI ERSTELLT');
          
          const tagFile = createTransponderFile(chipId);
          if (tagFile) {
            broadcastToGui({
              type: 'transponder',
              chipId: chipId,
              uid: tag.epc,
              tag: tagFile,
              rssi: tag.rssi
            });
          }
        }
      }
    });
    
    llrpReader.on('error', (err) => {
      logLine('✗ LLRP Fehler:', err.message);
      broadcastToGui({
        type: 'status',
        connected: false,
        message: 'LLRP Fehler: ' + err.message
      });
    });
    
    llrpReader.on('disconnected', () => {
      logLine('✗ LLRP Reader getrennt');
      broadcastToGui({
        type: 'status',
        connected: false,
        message: 'LLRP Reader getrennt'
      });
      llrpReader = null;
      
      setTimeout(() => {
        if (!llrpReader && readerConfig.protocol === 'llrp') {
          logLine('⟳ Versuche LLRP Reconnect...');
          connectToReader();
        }
      }, 5000);
    });
    
    llrpReader.on('capabilities', () => {
      logLine('  ✓ Reader Capabilities empfangen');
    });
    
    llrpReader.on('rospec_added', () => {
      logLine('  ✓ ROSpec hinzugefügt');
    });
    
    llrpReader.on('rospec_enabled', () => {
      logLine('  ✓ ROSpec aktiviert');
    });
    
    llrpReader.on('rospec_started', () => {
      logLine('  ✓ ROSpec gestartet - Reader aktiv');
    });
    
    // LLRP Protocol Handler mit Socket verbinden
    llrpReader.connect(socket);
    
    broadcastToGui({
      type: 'status',
      connected: true,
      message: 'Verbunden - LLRP wird initialisiert...'
    });
  });
  
  socket.on('error', (err) => {
    logLine('✗ LLRP Socket-Fehler:', err.message);
    broadcastToGui({
      type: 'status',
      connected: false,
      message: 'LLRP Fehler: ' + err.message
    });
    
    if (llrpReader) {
      llrpReader = null;
    }
    
    setTimeout(() => {
      if (!llrpReader && readerConfig.protocol === 'llrp') {
        logLine('⟳ Versuche LLRP Reconnect...');
        connectToReader();
      }
    }, 5000);
  });
}

// Reader konfigurieren (ifm DTE804 Protokoll)
function configureReader() {
  if (!readerClient || !readerClient.writable) {
    logLine('⚠ Kann Reader nicht konfigurieren - keine Verbindung');
    return;
  }
  
  logLine('→ Konfiguriere DTE804 Reader...');
  
  // 1. DTE-Unit konfigurieren
  readerClient.write("CU_00_00_00_00_00_AS\r\n", (err) => {
    if (err) {
      logLine('✗ Fehler bei CU-Befehl:', err.message);
      return;
    }
    logLine('  ✓ CU-Befehl gesendet (Unit Config)');
    
    // 2. Channel konfigurieren (nach 500ms)
    setTimeout(() => {
      readerClient.write("CI_01_11_0000_002_000_00_00_00\r\n", (err) => {
        if (err) {
          logLine('✗ Fehler bei CI-Befehl:', err.message);
          return;
        }
        logLine('  ✓ CI-Befehl gesendet (Channel Config)');
        
        // 3. Jetzt erst Polling starten
        setTimeout(() => {
          logLine('✓ Reader konfiguriert - starte Polling');
          
          broadcastToGui({
            type: 'status',
            connected: true,
            message: 'Reader bereit - Polling aktiv'
          });
          
          if (readerConfig.cmdMode) {
            startCmdPolling();
          }
        }, 1000);
      });
    }, 500);
  });
}

// CMD-Mode: Kontinuierliches Polling starten
function startCmdPolling() {
  if (cmdPollingInterval) {
    clearInterval(cmdPollingInterval);
  }
  
  logLine('✓ Starte CMD-Polling (alle', readerConfig.pollInterval, 'ms - RACE MODE)');
  
  cmdPollingInterval = setInterval(() => {
    if (readerClient && readerClient.writable) {
      // ifm DTE804 Protokoll: RP_01 = Read Port 01
      const readCmd = "RP_01\r\n";
      
      try {
        readerClient.write(readCmd);
      } catch (e) {
        logLine('✗ Fehler beim Senden des Read-Kommandos:', e.message);
      }
    }
  }, readerConfig.pollInterval);
}

// CMD-Mode: Polling stoppen
function stopCmdPolling() {
  if (cmdPollingInterval) {
    clearInterval(cmdPollingInterval);
    cmdPollingInterval = null;
    logLine('Polling gestoppt');
  }
}

// Reader-Verbindung trennen
function disconnectFromReader() {
  stopCmdPolling();
  
  // TCP-Reader (ifm DTE804)
  if (readerClient) {
    readerClient.destroy();
    readerClient = null;
    logLine('TCP Reader-Verbindung getrennt');
  }
  
  // LLRP-Reader (Impinj R420, etc.)
  if (llrpReader) {
    llrpReader.disconnect();
    llrpReader = null;
    logLine('LLRP Reader-Verbindung getrennt');
  }
}

// Reader-Daten verarbeiten (ifm DTE804 Protokoll)
function handleReaderData(rawData) {
  // Buffer für unvollständige Nachrichten
  readerBuffer += rawData.toString('ascii');
  
  // Prüfe ob vollständige Nachricht (endet mit \r\n)
  if (!readerBuffer.includes('\r\n')) {
    return; // Warte auf Rest
  }
  
  // Verarbeite alle vollständigen Nachrichten im Buffer
  const messages = readerBuffer.split('\r\n');
  readerBuffer = messages.pop() || ''; // Letzter Teil bleibt im Buffer
  
  for (const msg of messages) {
    if (msg.trim().length === 0) continue;
    
    processReaderMessage(msg.trim());
  }
}

// Einzelne Reader-Nachricht verarbeiten
function processReaderMessage(msg) {
  const parts = msg.split('_');
  
  // Konfigurationsantworten (CU/CI)
  if (parts[0] === 'CU' || parts[0] === 'CI') {
    const diagnosis = parts[2];
    if (diagnosis === '01') {
      logLine('⚠ Reader Konfiguration meldet Diagnose-Fehler');
    } else {
      logLine('  ✓ ' + parts[0] + ' Konfiguration OK');
    }
    return;
  }
  
  // Nur RP (Read Port) Nachrichten verarbeiten
  if (parts[0] !== 'RP') return;
  
  const diagnosis = parts[2];
  if (diagnosis === '01') {
    logLine('⚠ Reader meldet Diagnose-Fehler bei RP');
    return;
  }
  
  const tagCount = parseInt(parts[3], 10);
  
  // Kein Tag = Keine Ausgabe (kein Log-Spam)
  if (tagCount === 0) return;
  
  logLine('🏁 TAGS ERKANNT:', tagCount);
  
  // EPC-Daten extrahieren
  for (let i = 0; i < tagCount; i++) {
    const baseIndex = 4 + (i * 4);
    const rssi = parts[baseIndex];
    const phase = parts[baseIndex + 1];
    const length = parts[baseIndex + 2];
    const epc = parts[baseIndex + 3];
    
    if (epc && epc.length > 0) {
      logLine('  📍 Tag', i+1, '- EPC:', epc, 'RSSI:', rssi);
      
      const chipId = parseChipId(epc);
      if (chipId) {
        // RACE: jede Rohlesung mit RSSI und Zeit an die Renn-UI (vor Debounce)
        broadcastToGui({ type: 'read', chipId: chipId, uid: epc, rssi: parseFloat(rssi), t: Date.now() });

        // DEBOUNCE: Prüfe ob dieser Tag kürzlich schon verarbeitet wurde
        const now = Date.now();
        const lastTimestamp = lastTagTimestamps.get(chipId);
        
        if (lastTimestamp && (now - lastTimestamp) < readerConfig.debounceTime) {
          const remaining = Math.ceil((readerConfig.debounceTime - (now - lastTimestamp)) / 1000);
          logLine('  ⏭️  Tag', chipId, 'ignoriert (Debounce:', remaining, 's verbleibend)');
          continue; // Überspringe diesen Tag
        }
        
        // Timestamp aktualisieren
        lastTagTimestamps.set(chipId, now);
        
        logLine('  ✓ Chip-ID:', chipId, '→ DATEI ERSTELLT');
        
        const tag = createTransponderFile(chipId);
        if (tag) {
          // NUR wenn Datei erstellt wurde, an GUI senden
          broadcastToGui({
            type: 'transponder',
            chipId: chipId,
            uid: epc,
            tag: tag,
            rssi: rssi
          });
        }
      } else {
        logLine('  ⚠ Konnte Chip-ID nicht parsen aus:', epc);
      }
    }
  }
}

// Chip-ID aus UID parsen
function parseChipId(uid) {
  const { format, chipLength, uidPosition, uidExtract, validationEnabled, validationPosition, validationLength, validationValue } = readerConfig;
  let chipId = null;
  
  try {
    // Chip-Validierung durchführen (falls aktiviert)
    if (validationEnabled && validationLength > 0 && validationValue) {
      const valEnd = validationPosition + validationLength;
      if (uid.length >= valEnd) {
        const checkValue = uid.substring(validationPosition, valEnd);
        if (checkValue !== validationValue) {
          logLine('  ⚠ Chip-Validierung fehlgeschlagen:', checkValue, '≠', validationValue);
          return null; // Chip wird nicht akzeptiert
        }
        logLine('  ✓ Chip-Validierung erfolgreich:', checkValue);
      } else {
        logLine('  ⚠ UID zu kurz für Validierung');
        return null;
      }
    }
    
    if (format === 'decimal') {
      // Extrahiere Ziffern ab der angegebenen Position
      if (uid.length >= uidPosition + uidExtract) {
        const extracted = uid.substring(uidPosition, uidPosition + uidExtract);
        logLine('  🔍 Extrahiert von Position', uidPosition, 'bis', (uidPosition + uidExtract), ':', extracted);
        
        // Nur Ziffern aus dem extrahierten String nehmen
        const digitsOnly = extracted.match(/\d+/);
        if (digitsOnly) {
          const decimal = parseInt(digitsOnly[0], 10);
          chipId = String(decimal).padStart(chipLength, '0').slice(0, chipLength);
        }
      } else {
        logLine('  ⚠ UID zu kurz für Dezimal-Extraktion (Länge:', uid.length, ', benötigt:', (uidPosition + uidExtract), ')');
      }
    } else if (format === 'hex') {
      // Hex zu Dezimal ab Position
      if (uid.length >= uidPosition + uidExtract) {
        const extracted = uid.substring(uidPosition, uidPosition + uidExtract);
        logLine('  🔍 Extrahiert von Position', uidPosition, 'bis', (uidPosition + uidExtract), ':', extracted);
        
        // Als Hex interpretieren
        const decimal = parseInt(extracted, 16);
        if (!isNaN(decimal)) {
          chipId = String(decimal).padStart(chipLength, '0').slice(0, chipLength);
        }
      } else {
        logLine('  ⚠ UID zu kurz für Hex-Extraktion (Länge:', uid.length, ', benötigt:', (uidPosition + uidExtract), ')');
      }
    } else if (format === 'uid') {
      // Extrahiere Teil aus UID - KORRIGIERTE VERSION
      const extractEnd = uidPosition + uidExtract;
      if (uid.length >= extractEnd) {
        const extracted = uid.substring(uidPosition, extractEnd);
        logLine('  🔍 Extrahiert von Position', uidPosition, 'bis', extractEnd, ':', extracted);
        
        // Versuche als Hex zu interpretieren, dann als Dezimal
        let decimal = parseInt(extracted, 16);
        if (isNaN(decimal)) {
          decimal = parseInt(extracted, 10);
        }
        
        if (!isNaN(decimal)) {
          chipId = String(decimal).padStart(chipLength, '0').slice(0, chipLength);
        }
      } else {
        logLine('  ⚠ UID zu kurz für Extraktion (Länge:', uid.length, ', benötigt:', extractEnd, ')');
      }
    }
  } catch (e) {
    logLine('✗ Parse-Fehler:', e.message);
  }
  
  return chipId;
}

// Transponder-Datei erstellen
function createTransponderFile(chipId) {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  const millis = String(date.getMilliseconds()).padStart(3, '0');
  
  const filename = `${chipId}CID_${year}${month}${day}_${hours}${minutes}${seconds}_${millis}.add`;
  const filepath = path.join(readerConfig.inboxPath, filename);
  
  try {
    fs.mkdirSync(readerConfig.inboxPath, { recursive: true });
    fs.writeFileSync(filepath, '', 'utf-8');
    logLine('✓ Datei erstellt:', filename);
    return filename;
  } catch (e) {
    logLine('✗ Fehler beim Erstellen:', filename, e.message);
    return null;
  }
}

// Server starten
httpServer.listen(PORT, () => {
  logLine('=====================================');
  logLine('✓ Backend Server erfolgreich gestartet!');
  logLine('Port:', PORT);
  logLine('WebSocket bereit für GUI');
  logLine('Inbox:', INBOX_DIR);
  logLine('DTE804 Race Mode (50ms Polling)');
  logLine('Log Limit: 200 KB');
  logLine('=====================================');
});

// Graceful Shutdown
process.on('SIGINT', () => {
  logLine('');
  logLine('Server wird beendet...');
  disconnectFromReader();
  httpServer.close(() => {
    logLine('Server gestoppt');
    process.exit(0);
  });
});

process.on('uncaughtException', (err) => {
  logLine('=====================================');
  logLine('UNERWARTETER FEHLER:', err.message);
  logLine('Stack:', err.stack);
  logLine('=====================================');
  process.exit(1);
});