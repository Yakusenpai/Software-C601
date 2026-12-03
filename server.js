// Dashboard daya kost/kontrakan: Express + SQLite + MQTT
const express = require('express'), session = require('express-session');
const bcrypt = require('bcryptjs'), mqtt = require('mqtt');
const { DatabaseSync } = require('node:sqlite');

const MQTT_URL = process.env.MQTT_URL || 'mqtt://localhost:1883';
const PORT = process.env.PORT || 3000;
const T = 'kost'; // prefix topic: kost/<device_id>/telemetry | tap  (publish: relay | ack)

const db = new DatabaseSync('data.db');
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE, hash TEXT);
CREATE TABLE IF NOT EXISTS facilities(device_id TEXT PRIMARY KEY, name TEXT, location TEXT);
CREATE TABLE IF NOT EXISTS cards(uid TEXT PRIMARY KEY, name TEXT, unit TEXT, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS sessions(id INTEGER PRIMARY KEY, uid TEXT, device_id TEXT, t_in INTEGER, t_out INTEGER,
  kwh_in REAL, kwh_out REAL, kwh REAL, cost REAL);
CREATE TABLE IF NOT EXISTS readings(id INTEGER PRIMARY KEY, device_id TEXT, ts INTEGER, v REAL, i REAL, p REAL, kwh REAL);
CREATE INDEX IF NOT EXISTS ix_r ON readings(device_id, ts);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
INSERT OR IGNORE INTO settings VALUES('tariff','1444.7');
`);
if (!db.prepare('SELECT 1 FROM users').get()) {
  const pw = process.env.ADMIN_PASSWORD || 'admin123';
  db.prepare('INSERT INTO users(username,hash) VALUES(?,?)').run('admin', bcrypt.hashSync(pw, 10));
  console.log('Admin dibuat: admin /', pw, '(GANTI SEGERA)');
}
const tariff = () => parseFloat(db.prepare("SELECT v FROM settings WHERE k='tariff'").get().v);
const last = {}; // pembacaan terakhir per device

// ---------- MQTT ----------
const client = mqtt.connect(MQTT_URL);
client.on('connect', () => { console.log('MQTT terhubung'); client.subscribe([`${T}/+/telemetry`, `${T}/+/tap`]); });
client.on('message', (topic, buf) => {
  let j; try { j = JSON.parse(buf.toString()); } catch { return; }
  const [, dev, kind] = topic.split('/');
  db.prepare('INSERT OR IGNORE INTO facilities VALUES(?,?,?)').run(dev, dev, '');
  if (kind === 'telemetry') {
    const r = { ts: Date.now(), v: +j.v || 0, i: +j.i || 0, p: +j.p || 0, kwh: +j.kwh || 0 };
    last[dev] = r;
    db.prepare('INSERT INTO readings(device_id,ts,v,i,p,kwh) VALUES(?,?,?,?,?,?)').run(dev, r.ts, r.v, r.i, r.p, r.kwh);
  } else if (kind === 'tap' && j.uid) handleTap(dev, String(j.uid).toUpperCase());
});
function ack(dev, status, extra = {}) {
  client.publish(`${T}/${dev}/relay`, status === 'in' ? 'ON' : 'OFF');
  client.publish(`${T}/${dev}/ack`, JSON.stringify({ status, ...extra }));
}
function handleTap(dev, uid) {
  const open = db.prepare('SELECT * FROM sessions WHERE device_id=? AND t_out IS NULL').get(dev);
  const kwhNow = last[dev]?.kwh ?? 0;
  if (open) {
    if (open.uid !== uid) return ack(dev, 'deny', { uid, reason: 'dipakai orang lain' });
    const kwh = Math.max(0, kwhNow - open.kwh_in), cost = kwh * tariff();
    db.prepare('UPDATE sessions SET t_out=?,kwh_out=?,kwh=?,cost=? WHERE id=?').run(Date.now(), kwhNow, kwh, cost, open.id);
    return ack(dev, 'out', { uid, kwh, cost });
  }
  const card = db.prepare('SELECT * FROM cards WHERE uid=? AND active=1').get(uid);
  if (!card) return ack(dev, 'deny', { uid, reason: 'kartu tidak terdaftar' });
  db.prepare('INSERT INTO sessions(uid,device_id,t_in,kwh_in) VALUES(?,?,?,?)').run(uid, dev, Date.now(), kwhNow);
  ack(dev, 'in', { uid, name: card.name });
}

// ---------- Web ----------
const app = express();
app.use(express.json());
app.use(session({ secret: process.env.SESSION_SECRET || 'ganti-rahasia-ini', resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 8 * 3600e3 } }));
app.use(express.static('public'));
const admin = (req, res, next) => req.session.uid ? next() : res.status(401).json({ error: 'Perlu login' });
const mask = u => u.length > 4 ? u.slice(0, 2) + '••' + u.slice(-2) : '••';

app.post('/api/login', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(req.body.username || '');
  if (!u || !bcrypt.compareSync(req.body.password || '', u.hash)) return res.status(401).json({ error: 'Username atau password salah' });
  req.session.uid = u.id; res.json({ ok: true });
});
app.post('/api/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get('/api/me', (req, res) => res.json({ admin: !!req.session.uid }));

// Publik (UID dimasking, nama disembunyikan; admin melihat lengkap)
app.get('/api/overview', (req, res) => {
  const isA = !!req.session.uid, now = Date.now();
  const facilities = db.prepare('SELECT * FROM facilities').all().map(f => {
    const l = last[f.device_id], s = db.prepare(`SELECT s.*, c.name, c.unit FROM sessions s LEFT JOIN cards c ON c.uid=s.uid
      WHERE device_id=? AND t_out IS NULL`).get(f.device_id);
    return { ...f, online: !!l && now - l.ts < 30000, v: l?.v, i: l?.i, p: l?.p, kwh: l?.kwh,
      active: s && { uid: isA ? s.uid : mask(s.uid), name: isA ? s.name : undefined, since: s.t_in,
        kwh: l ? Math.max(0, l.kwh - s.kwh_in) : 0 } };
  });
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const today = db.prepare(`SELECT COALESCE(SUM(kwh),0) kwh, COALESCE(SUM(cost),0) cost FROM sessions WHERE t_out>=?`).get(d0.getTime());
  res.json({ facilities, today, tariff: tariff() });
});
app.get('/api/live/:dev', (req, res) => res.json(db.prepare(
  'SELECT ts,p,v,i FROM readings WHERE device_id=? AND ts>? ORDER BY ts').all(req.params.dev, Date.now() - 10 * 60e3)));
app.get('/api/recap/:period', (req, res) => {
  const f = { day: ['%Y-%m-%d', 14], week: ['%Y-W%W', 12], year: ['%Y-%m', 12] }[req.params.period];
  if (!f) return res.status(400).end();
  const rows = db.prepare(`SELECT strftime('${f[0]}', t_out/1000,'unixepoch','localtime') k, SUM(kwh) kwh, SUM(cost) cost
    FROM sessions WHERE t_out IS NOT NULL GROUP BY k ORDER BY k DESC LIMIT ?`).all(f[1]);
  res.json(rows.reverse());
});

// Admin
app.get('/api/admin/cards', admin, (_, res) => res.json(db.prepare('SELECT * FROM cards ORDER BY name').all()));
app.post('/api/admin/cards', admin, (req, res) => {
  const { uid, name, unit } = req.body; if (!uid || !name) return res.status(400).json({ error: 'UID dan nama wajib' });
  db.prepare(`INSERT INTO cards(uid,name,unit) VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET name=excluded.name, unit=excluded.unit`)
    .run(uid.toUpperCase().trim(), name, unit || ''); res.json({ ok: true });
});
app.patch('/api/admin/cards/:uid', admin, (req, res) => {
  db.prepare('UPDATE cards SET active=? WHERE uid=?').run(req.body.active ? 1 : 0, req.params.uid); res.json({ ok: true });
});
app.delete('/api/admin/cards/:uid', admin, (req, res) => { db.prepare('DELETE FROM cards WHERE uid=?').run(req.params.uid); res.json({ ok: true }); });
app.put('/api/admin/facilities/:dev', admin, (req, res) => {
  db.prepare('UPDATE facilities SET name=?, location=? WHERE device_id=?').run(req.body.name, req.body.location || '', req.params.dev); res.json({ ok: true });
});
app.put('/api/admin/tariff', admin, (req, res) => {
  const t = parseFloat(req.body.tariff); if (!(t > 0)) return res.status(400).json({ error: 'Tarif tidak valid' });
  db.prepare("UPDATE settings SET v=? WHERE k='tariff'").run(String(t)); res.json({ ok: true });
});
app.get('/api/admin/sessions', admin, (_, res) => res.json(db.prepare(`SELECT s.*, c.name, c.unit FROM sessions s
  LEFT JOIN cards c ON c.uid=s.uid ORDER BY s.t_in DESC LIMIT 100`).all()));

app.listen(PORT, () => console.log('Dashboard: http://localhost:' + PORT));
