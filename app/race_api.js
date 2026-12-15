/* Carrera Zeitnahme – kleine HTTP-API für die Renn-Oberfläche
 *
 *   GET    /api/history          letzte Rennen (neueste zuerst)
 *   POST   /api/history          ein Rennen anhängen
 *   POST   /api/history/import   {list:[...]} übernehmen, wenn der Server-Verlauf leer ist
 *   DELETE /api/history          Verlauf löschen
 *   GET    /api/history.csv      Verlauf als CSV (Excel, Semikolon)
 *   GET    /api/profiles         Fahrerliste
 *   PUT    /api/profiles         Fahrerliste speichern ({list:[...]})
 *   GET    /api/version          installierte Version
 *   GET    /api/update/check     neueste Version auf GitHub
 *   POST   /api/update           neueste Version von GitHub installieren und neu starten
 *   GET    /api/netcheck         Netzwerk zum Reader prüfen
 *   GET    /api/scan             Reader im LAN suchen (Port 33000 ifm TCP/IP, 5084 LLRP)
 *   GET    /api/pi-ip            LAN-Adresse des Pi (eth0)
 *   POST   /api/pi-ip            LAN-Adresse ändern ({address, prefix} oder {dhcp:true})
 *
 * Daten liegen in ./data (wird bei Updates nicht überschrieben).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const https = require('https');
const { spawn, execFile } = require('child_process');

const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const REPO = 'ch-softapp/carrera';
const BRANCH = 'main';
const MAX_HISTORY = 200;

try { fs.mkdirSync(DATA, { recursive: true }); } catch (e) {}

function readJson(name, def) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, name), 'utf8')); } catch (e) { return def; }
}
function writeJson(name, val) {
  const p = path.join(DATA, name);
  fs.writeFileSync(p + '.tmp', JSON.stringify(val));
  fs.renameSync(p + '.tmp', p);
}
function readBody(req, max) {
  max = max || 4e6;
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', c => { b += c; if (b.length > max) { reject(new Error('Anfrage zu groß')); req.destroy(); } });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(new Error('Ungültiges JSON')); } });
    req.on('error', reject);
  });
}
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(JSON.stringify(obj));
}
function readerAddr() {
  const c = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'rfid_config.json'), 'utf8')); } catch (e) { return {}; } })();
  return { ip: c.ip || '192.168.0.79', port: c.port || 33000 };
}

/* ---------- GitHub ---------- */
function ghGet(url, asStream) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'carrera-zeitnahme', 'Accept': 'application/vnd.github+json' }, timeout: 15000 }, r => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) { r.resume(); return ghGet(r.headers.location, asStream).then(resolve, reject); }
      if (r.statusCode !== 200) { r.resume(); return reject(new Error('GitHub antwortet ' + r.statusCode)); }
      if (asStream) return resolve(r);
      let b = ''; r.on('data', c => b += c); r.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung – hat der Pi Internet (WLAN)?')));
    req.on('error', reject);
  });
}
async function latestCommit() {
  const c = await ghGet('https://api.github.com/repos/' + REPO + '/commits/' + BRANCH);
  return { sha: c.sha, short: c.sha.slice(0, 7), message: (c.commit && c.commit.message || '').split('\n')[0], date: c.commit && c.commit.committer && c.commit.committer.date };
}
let updating = false;
async function doUpdate() {
  const latest = await latestCommit();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'carrera-'));
  const stream = await ghGet('https://codeload.github.com/' + REPO + '/tar.gz/' + latest.sha, true);
  await new Promise((resolve, reject) => {
    const tar = spawn('tar', ['-xzf', '-', '-C', tmp]);
    stream.pipe(tar.stdin);
    tar.on('error', reject);
    tar.on('close', code => code === 0 ? resolve() : reject(new Error('Entpacken fehlgeschlagen (' + code + ')')));
  });
  const top = fs.readdirSync(tmp).find(n => fs.existsSync(path.join(tmp, n, 'app', 'race.html')));
  if (!top) throw new Error('Im Download fehlt app/race.html');
  const src = path.join(tmp, top, 'app');
  // Eigene Einstellungen und Daten behalten
  for (const keep of ['rfid_config.json', 'data', 'inbox']) {
    fs.rmSync(path.join(src, keep), { recursive: true, force: true });
  }
  fs.cpSync(src, ROOT, { recursive: true, force: true });
  fs.rmSync(tmp, { recursive: true, force: true });
  writeJson('version.json', { sha: latest.sha, short: latest.short, message: latest.message, date: latest.date, installed: new Date().toISOString() });
  return latest;
}

/* ---------- Netzwerk-Check ---------- */
function tcpCheck(host, port, ms) {
  return new Promise(resolve => {
    const s = net.connect({ host, port });
    const done = (ok, err) => { s.destroy(); resolve({ ok, err }); };
    s.setTimeout(ms, () => done(false, 'TIMEOUT'));
    s.on('connect', () => done(true));
    s.on('error', e => done(false, e.code || e.message));
  });
}
function sameNet(a, b, mask) {
  const n = x => x.split('.').reduce((v, o) => (v << 8) + (+o), 0) >>> 0;
  const m = n(mask);
  return (n(a) & m) === (n(b) & m);
}
async function netcheck() {
  const { ip, port } = readerAddr();
  const out = [];
  const ifs = os.networkInterfaces();
  const eth = ifs.eth0 || null;
  if (process.platform === 'linux') {
    let carrier = null;
    try { carrier = fs.readFileSync('/sys/class/net/eth0/carrier', 'utf8').trim() === '1'; } catch (e) {}
    out.push(carrier
      ? { ok: true, name: 'LAN-Kabel', text: 'Verbindung an eth0 erkannt' }
      : { ok: false, name: 'LAN-Kabel', text: 'Keine Verbindung an eth0', hint: 'Kabel zwischen Pi und Reader prüfen. Hat der Reader Strom (24 V)?' });
  }
  const v4 = (eth || []).filter(a => a.family === 'IPv4' || a.family === 4);
  const inNet = v4.find(a => sameNet(a.address, ip, a.netmask));
  out.push(inNet
    ? { ok: true, name: 'IP-Adresse', text: 'Pi hat ' + inNet.address + ', Reader ' + ip }
    : { ok: false, name: 'IP-Adresse', text: v4.length ? 'eth0 hat ' + v4.map(a => a.address).join(', ') + ' – nicht im Netz des Readers (' + ip + ')' : 'eth0 hat keine IPv4-Adresse',
        hint: 'Pi braucht eine Adresse im selben Netz, z. B. 192.168.0.50/24 (im Image voreingestellt).' });
  const r = await tcpCheck(ip, port, 2500);
  const hints = { ENETUNREACH: 'Netz nicht erreichbar – Kabel oder IP-Adresse des Pi prüfen.', EHOSTUNREACH: 'Reader antwortet nicht – Strom und Kabel prüfen.',
    ECONNREFUSED: 'Reader erreichbar, aber Port ' + port + ' ist zu. Ist eine andere Software verbunden?', TIMEOUT: 'Keine Antwort – Reader-IP prüfen.' };
  out.push(r.ok
    ? { ok: true, name: 'Reader', text: ip + ':' + port + ' erreichbar' }
    : { ok: false, name: 'Reader', text: ip + ':' + port + ' nicht erreichbar (' + r.err + ')', hint: hints[r.err] || '' });
  const g = await tcpCheck('codeload.github.com', 443, 3000);
  out.push(g.ok
    ? { ok: true, name: 'Internet', text: 'GitHub erreichbar – Updates möglich' }
    : { ok: null, name: 'Internet', text: 'Kein Internet', hint: 'Nur für Updates nötig. WLAN im Raspberry Pi Imager oder per „sudo nmtui“ einrichten.' });
  return out;
}

/* ---------- Reader suchen ---------- */
function ipToInt(ip){ return ip.split('.').reduce((v, o) => (v << 8) + (+o), 0) >>> 0; }
function intToIp(n){ return [24, 16, 8, 0].map(s => (n >>> s) & 255).join('.'); }
function httpTitle(ip){
  return new Promise(resolve => {
    const req = require('http').get({ host: ip, port: 80, path: '/', timeout: 1500 }, r => {
      let b = ''; r.on('data', c => { if (b.length < 20000) b += c; });
      r.on('end', () => { const m = b.match(/<title>([^<]{1,80})<\/title>/i); resolve(m ? m[1].trim() : ''); });
    });
    req.on('timeout', () => req.destroy()); req.on('error', () => resolve(''));
  });
}
async function scan(){
  const ifs = os.networkInterfaces();
  const nets = [];
  for (const [name, addrs] of Object.entries(ifs)){
    if (name === 'lo') continue;
    for (const a of addrs || []){
      if (!(a.family === 'IPv4' || a.family === 4) || a.internal) continue;
      // höchstens ein /24 je Adresse durchsuchen
      const base = ipToInt(a.address) & 0xFFFFFF00;
      if (!nets.some(n => n.base === base)) nets.push({ base, iface: name, self: a.address });
    }
  }
  const targets = [];
  nets.forEach(n => { for (let h = 1; h < 255; h++){ const ip = intToIp(n.base + h); if (ip !== n.self) targets.push({ ip, iface: n.iface }); } });
  const PORTS = [33000, 5084];
  const found = [];
  let i = 0;
  async function worker(){
    while (i < targets.length){
      const t = targets[i++];
      for (const port of PORTS){
        const r = await tcpCheck(t.ip, port, 400);
        if (r.ok){
          let f = found.find(x => x.ip === t.ip);
          if (!f){ f = { ip: t.ip, iface: t.iface, ports: [] }; found.push(f); }
          f.ports.push(port);
        }
      }
    }
  }
  await Promise.all(Array.from({ length: 64 }, worker));
  for (const f of found){
    f.title = await httpTitle(f.ip);
    f.type = f.ports.includes(33000) ? 'ifm TCP/IP (z. B. DTE804)' : 'LLRP-Reader';
  }
  found.sort((a, b) => ipToInt(a.ip) - ipToInt(b.ip));
  return { nets: nets.map(n => intToIp(n.base) + '/24 (' + n.iface + ')'), found };
}

/* ---------- LAN-Adresse des Pi (NetworkManager) ---------- */
const NM_CON = 'carrera-eth0';
function run(cmd, args){
  return new Promise(resolve => execFile(cmd, args, { timeout: 20000 }, (err, stdout, stderr) =>
    resolve({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || (err && err.message) || '').trim() })));
}
async function piIp(){
  const eth = (os.networkInterfaces().eth0 || []).filter(a => a.family === 'IPv4' || a.family === 4).map(a => a.address + '/' + (a.cidr ? a.cidr.split('/')[1] : '24'));
  if (process.platform !== 'linux') return { editable: false, current: eth, note: 'Nur auf dem Pi änderbar' };
  const r = await run('nmcli', ['-g', 'ipv4.method,ipv4.addresses', 'con', 'show', NM_CON]);
  if (!r.ok) return { editable: false, current: eth, note: 'Verbindung „' + NM_CON + '“ nicht gefunden' };
  const [method, addrs] = r.out.split('\n');
  return { editable: true, method, configured: (addrs || '').split(',').map(x => x.trim()).filter(Boolean), current: eth };
}
async function setPiIp(b){
  if (process.platform !== 'linux') throw new Error('Nur auf dem Pi möglich');
  let args;
  if (b.dhcp) args = ['con', 'mod', NM_CON, 'ipv4.method', 'auto', 'ipv4.addresses', ''];
  else {
    const a = String(b.address || '').trim(), p = parseInt(b.prefix || 24, 10);
    const ok = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
    if (!ok || ok.slice(1).some(o => +o > 255) || +ok[4] === 0 || +ok[4] === 255) throw new Error('Ungültige Adresse: ' + a);
    if (!(p >= 8 && p <= 30)) throw new Error('Ungültige Netzmaske /' + p);
    args = ['con', 'mod', NM_CON, 'ipv4.method', 'manual', 'ipv4.addresses', a + '/' + p];
  }
  const m = await run('sudo', ['-n', 'nmcli'].concat(args));
  if (!m.ok) throw new Error('Speichern fehlgeschlagen: ' + m.err);
  const up = await run('sudo', ['-n', 'nmcli', 'con', 'up', NM_CON]);
  const state = await piIp();
  return Object.assign(state, { applied: up.ok, warning: up.ok ? '' : 'Gespeichert. Aktiv wird die Adresse, sobald ein LAN-Kabel steckt (' + up.err + ')' });
}

/* ---------- CSV ---------- */
function csv(list) {
  const num = ms => ms == null ? '' : (ms / 1000).toFixed(3).replace('.', ',');
  const q = s => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
  const MODES = { laps: 'Feste Runden', most: 'Meiste Runden', best: 'Schnellste Runde', train: 'Training' };
  const lines = ['Datum;Modus;Platz;Fahrer;Runden;Beste Runde (s);Durchschnitt (s);Gesamtzeit (s);Abstand;Fehlstart'];
  list.forEach(r => (r.rows || []).forEach((d, i) => {
    lines.push([q(new Date(r.date).toLocaleString('de-DE')), q(MODES[r.mode] || r.mode), i + 1, q(d.name), d.laps,
      num(d.best), num(d.avg), num(d.total), q(d.gap || ''), d.falseStart ? 'ja' : ''].join(';'));
  }));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/* ---------- Router ---------- */
async function handle(req, res) {
  const url = req.url.split('?')[0];
  try {
    if (url === '/api/history' && req.method === 'GET') return send(res, 200, readJson('history.json', { list: [] }));
    if (url === '/api/history' && req.method === 'POST') {
      const r = await readBody(req);
      if (!r || !Array.isArray(r.rows)) return send(res, 400, { error: 'rows fehlt' });
      const h = readJson('history.json', { list: [] });
      h.list.unshift(r); h.list = h.list.slice(0, MAX_HISTORY);
      writeJson('history.json', h);
      return send(res, 200, { ok: true, count: h.list.length });
    }
    if (url === '/api/history/import' && req.method === 'POST') {
      const b = await readBody(req);
      const h = readJson('history.json', { list: [] });
      if (!h.list.length && Array.isArray(b.list)) { h.list = b.list.slice(0, MAX_HISTORY); writeJson('history.json', h); }
      return send(res, 200, h);
    }
    if (url === '/api/history' && req.method === 'DELETE') { writeJson('history.json', { list: [] }); return send(res, 200, { ok: true }); }
    if (url === '/api/history.csv') {
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="carrera-rennen.csv"' });
      return res.end(csv(readJson('history.json', { list: [] }).list));
    }
    if (url === '/api/profiles' && req.method === 'GET') return send(res, 200, readJson('profiles.json', { list: [] }));
    if (url === '/api/profiles' && req.method === 'PUT') {
      const b = await readBody(req);
      if (!Array.isArray(b.list)) return send(res, 400, { error: 'list fehlt' });
      writeJson('profiles.json', { list: b.list.slice(0, 100) });
      return send(res, 200, { ok: true });
    }
    if (url === '/api/version') return send(res, 200, readJson('version.json', { short: 'Image', message: 'Version aus dem SD-Karten-Image' }));
    if (url === '/api/update/check') {
      const latest = await latestCommit();
      const cur = readJson('version.json', {});
      return send(res, 200, { latest, installed: cur, upToDate: cur.sha === latest.sha });
    }
    if (url === '/api/update' && req.method === 'POST') {
      if (updating) return send(res, 409, { error: 'Update läuft bereits' });
      updating = true;
      try {
        const v = await doUpdate();
        send(res, 200, { ok: true, version: v });
        // Dienste neu starten (systemd startet beide wieder)
        setTimeout(() => {
          if (process.platform === 'linux') execFile('pkill', ['-f', 'rfid_backend.js'], () => process.exit(0));
          else process.exit(0);
        }, 800);
      } finally { updating = false; }
      return;
    }
    if (url === '/api/netcheck') return send(res, 200, { checks: await netcheck() });
    if (url === '/api/scan') return send(res, 200, await scan());
    if (url === '/api/pi-ip' && req.method === 'GET') return send(res, 200, await piIp());
    if (url === '/api/pi-ip' && req.method === 'POST') return send(res, 200, await setPiIp(await readBody(req)));
    send(res, 404, { error: 'unbekannt' });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
}

module.exports = { handle };
