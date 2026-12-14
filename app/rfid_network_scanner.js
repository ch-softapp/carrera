/* RFID GUI Server
 * Einfacher HTTP-Server der die HTML-GUI ausliefert
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.argv[2] || 8789;
const BACKEND_PORT = process.argv[3] || 8788;
const GUI_FILE = path.join(__dirname, 'rfid_gui.html');
const LOG_FILE = path.join(__dirname, 'rfid_gui_server.log');

// Logging
function logLine() {
  const line = '[' + new Date().toISOString() + '] ' + Array.from(arguments).join(' ') + '\n';
  try { fs.appendFileSync(LOG_FILE, line); } catch {}
  console.log.apply(console, arguments);
}

logLine('=====================================');
logLine('RFID GUI Server wird gestartet...');
logLine('Port:', PORT);
logLine('Backend Port:', BACKEND_PORT);
logLine('GUI-Datei:', GUI_FILE);
logLine('=====================================');

// Prüfe ob GUI-Datei existiert
if (!fs.existsSync(GUI_FILE)) {
  logLine('=====================================');
  logLine('FEHLER: rfid_gui.html nicht gefunden!');
  logLine('=====================================');
  logLine('Pfad:', GUI_FILE);
  logLine('');
  logLine('Bitte stelle sicher, dass rfid_gui.html');
  logLine('im gleichen Ordner wie dieser Server liegt.');
  logLine('');
  logLine('Benoetigte Dateien:');
  logLine('  - start_rfid.bat');
  logLine('  - rfid_backend.js');
  logLine('  - rfid_gui_server.js (diese Datei)');
  logLine('  - rfid_gui.html (FEHLT!)');
  logLine('  - package.json');
  logLine('=====================================');
  console.log('\nDruecke eine Taste zum Beenden...');
  process.stdin.once('data', () => process.exit(1));
  setTimeout(() => process.exit(1), 30000); // Auto-exit nach 30s
  return;
}

logLine('✓ GUI-Datei gefunden');

const server = http.createServer((req, res) => {
  const clientIp = req.socket.remoteAddress;
  logLine('→ Request:', req.method, req.url, 'von', clientIp);
  
  // Nur die GUI-Datei ausliefern
  if (req.url === '/' || req.url === '/index.html') {
    fs.readFile(GUI_FILE, 'utf-8', (err, data) => {
      if (err) {
        logLine('✗ FEHLER beim Laden der GUI:', err.message);
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Fehler beim Laden der GUI: ' + err.message);
        return;
      }
      
      // WebSocket-Port in die HTML einfügen (damit GUI weiß wo Backend ist)
      const modifiedData = data.replace(
        'ws://localhost:8788',
        `ws://localhost:${BACKEND_PORT}`
      );
      
      res.writeHead(200, { 
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      res.end(modifiedData);
      logLine('✓ GUI ausgeliefert an', clientIp);
    });
  } else if (req.url === '/health') {
    // Health-Check Endpoint
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'ok',
      server: 'RFID GUI Server',
      port: PORT,
      backendPort: BACKEND_PORT,
      timestamp: new Date().toISOString()
    }));
    logLine('Health-Check von', clientIp);
  } else {
    logLine('✗ 404 - Nicht gefunden:', req.url);
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 - Not Found\n\nVerfuegbare Endpoints:\n  GET /        - RFID GUI\n  GET /health  - Health Check');
  }
});

server.on('error', (err) => {
  logLine('=====================================');
  logLine('✗ SERVER FEHLER:', err.message);
  logLine('=====================================');
  
  if (err.code === 'EADDRINUSE') {
    logLine('Port', PORT, 'ist bereits belegt!');
    logLine('');
    logLine('Mögliche Ursachen:');
    logLine('  - Ein anderes Programm nutzt Port', PORT);
    logLine('  - Der GUI-Server läuft bereits');
    logLine('  - Der Watcher läuft auf diesem Port');
    logLine('');
    logLine('Lösungen:');
    logLine('  1. Beende das andere Programm');
    logLine('  2. Starte start_rfid.bat mit anderem Port');
    logLine('  3. Ändere PORT in dieser Datei');
  } else if (err.code === 'EACCES') {
    logLine('Keine Berechtigung für Port', PORT);
    logLine('Versuche einen Port über 1024 (z.B. 8789)');
  }
  
  logLine('=====================================');
  console.log('\nDruecke eine Taste zum Beenden...');
  process.stdin.once('data', () => process.exit(1));
  setTimeout(() => process.exit(1), 30000); // Auto-exit nach 30s
});

server.listen(PORT, () => {
  logLine('=====================================');
  logLine('✓ GUI Server erfolgreich gestartet!');
  logLine('=====================================');
  logLine('URL:           http://localhost:' + PORT);
  logLine('Health-Check:  http://localhost:' + PORT + '/health');
  logLine('Backend (WS):  ws://localhost:' + BACKEND_PORT);
  logLine('');
  logLine('Browser sollte sich automatisch öffnen...');
  logLine('Falls nicht, öffne manuell:');
  logLine('  http://localhost:' + PORT);
  logLine('=====================================');
});

// Graceful Shutdown
process.on('SIGINT', () => {
  logLine('');
  logLine('GUI Server wird beendet...');
  server.close(() => {
    logLine('✓ GUI Server gestoppt');
    process.exit(0);
  });
});

process.on('SIGTERM', () => {
  logLine('');
  logLine('GUI Server wird beendet (SIGTERM)...');
  server.close(() => {
    logLine('✓ GUI Server gestoppt');
    process.exit(0);
  });
});

process.on('uncaughtException', (err) => {
  logLine('=====================================');
  logLine('✗ UNERWARTETER FEHLER:', err.message);
  logLine('Stack:', err.stack);
  logLine('=====================================');
  console.log('\nDruecke eine Taste zum Beenden...');
  process.stdin.once('data', () => process.exit(1));
  setTimeout(() => process.exit(1), 5000);
});

logLine('Warte auf Anfragen...');