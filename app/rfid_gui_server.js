/* RFID GUI Server
 * Liefert die HTML-GUI aus
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const raceApi = require('./race_api');

const PORT = process.argv[2] || 8789;
const BACKEND_PORT = process.argv[3] || 8788;
const GUI_FILE = path.join(__dirname, 'rfid_gui.html');
const RACE_FILE = path.join(__dirname, 'race.html');
const LOG_FILE = path.join(__dirname, 'rfid_gui_server.log');

function log() {
  const line = '[' + new Date().toISOString() + '] ' + Array.from(arguments).join(' ') + '\n';
  try { fs.appendFileSync(LOG_FILE, line); } catch {}
  console.log.apply(console, arguments);
}

log('=====================================');
log('RFID GUI Server startet...');
log('Port:', PORT);
log('Backend Port:', BACKEND_PORT);
log('GUI-Datei:', GUI_FILE);
log('=====================================');

if (!fs.existsSync(GUI_FILE)) {
  log('FEHLER: rfid_gui.html nicht gefunden!');
  log('Pfad:', GUI_FILE);
  console.log('\nDruecke eine Taste zum Beenden...');
  process.stdin.once('data', () => process.exit(1));
  setTimeout(() => process.exit(1), 30000);
  return;
}

log('GUI-Datei gefunden');

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) { raceApi.handle(req, res); return; }
  log('Request:', req.method, req.url);

  if (req.url === '/race' || req.url === '/race.html') {
    fs.readFile(RACE_FILE, 'utf-8', (err, data) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Fehler: ' + err.message);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(data.replace('__BACKEND_PORT__', String(BACKEND_PORT)));
    });
  } else if (req.url.startsWith('/fonts/')) {
    // Schriften für die Renn-Oberfläche (offline, ohne Internet)
    const name = path.basename(decodeURIComponent(req.url.split('?')[0]));
    const file = path.join(__dirname, 'fonts', name);
    if (!/^[\w.-]+\.woff2$/.test(name) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'font/woff2', 'Cache-Control': 'max-age=31536000' });
    fs.createReadStream(file).pipe(res);
  } else if (req.url === '/' || req.url === '/index.html') {
    fs.readFile(GUI_FILE, 'utf-8', (err, data) => {
      if (err) {
        log('Fehler beim Laden:', err.message);
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Fehler: ' + err.message);
        return;
      }
      
      const modified = data.replace('ws://localhost:8788', 'ws://localhost:' + BACKEND_PORT);
      
      res.writeHead(200, { 
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      res.end(modified);
      log('GUI ausgeliefert');
    });
  } else {
    log('404:', req.url);
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('404 - Not Found');
  }
});

server.on('error', (err) => {
  log('=====================================');
  log('SERVER FEHLER:', err.message);
  log('=====================================');
  
  if (err.code === 'EADDRINUSE') {
    log('Port', PORT, 'bereits belegt!');
  }
  
  log('=====================================');
  process.exit(1);
});

server.listen(PORT, () => {
  log('=====================================');
  log('GUI Server gestartet!');
  log('URL: http://localhost:' + PORT);
  log('=====================================');
});

process.on('SIGINT', () => {
  log('Server wird beendet...');
  server.close(() => {
    log('Server gestoppt');
    process.exit(0);
  });
});