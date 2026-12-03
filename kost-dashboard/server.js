// Dashboard daya kost/kontrakan: Express + SQLite (node:sqlite)
// Data masuk dari master ESP32 lewat HTTP (POST /api/device/ingest), tanpa MQTT.
const express = require('express'), session = require('express-session'), bcrypt = require('bcryptjs');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const DEVICE_KEY = process.env.DEVICE_KEY || 'ganti-kunci-rahasia-ini'; // sama dengan DEVICE_KEY di config.h

const db = new DatabaseSync('kost.db');
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE, hash TEXT);
CREATE TABLE IF NOT EXISTS facilities(device_id TEXT PRIMARY KEY, name TEXT, location TEXT);
CREATE TABLE IF NOT EXISTS cards(uid TEXT PRIMARY KEY, name TEXT, unit TEXT, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS sessions(id INTEGER PRIMARY KEY, uid TEXT, device_id TEXT, t_in INTEGER, t_out INTEGER,
  kwh REAL DEFAULT 0, cost REAL DEFAULT 0, reason INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_s ON sessions(device_id, t_out);
CREATE TABLE IF NOT EXISTS readings(id INTEGER PRIMARY KEY, device_id TEXT, ts INTEGER, v REAL, i REAL, p REAL);
CREATE INDEX IF NOT EXISTS ix_r ON readings(device_id, ts);
CREATE TABLE IF NOT EXISTS seen(device_id TEXT, boot INTEGER, seq INTEGER, at INTEGER, PRIMARY KEY(device_id, boot, seq));
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
INSERT OR IGNORE INTO settings VALUES('tariff','1352');
`);
if (!db.prepare('SELECT 1 FROM users').get()) {
  const pw = process.env.ADMIN_PASSWORD || 'admin123';
  db.prepare('INSERT INTO users(username,hash) VALUES(?,?)').run('admin', bcrypt.hashSync(pw, 10));
  console.log('Admin dibuat: admin /', pw, '(GANTI SEGERA)');
}
const tariff = () => parseFloat(db.prepare("SELECT v FROM settings WHERE k='tariff'").get().v);
const last = {};            // data langsung terakhir per fasum
let lastRejected = null;    // kartu terakhir yang ditolak alat (membantu mendaftarkan kartu)

// "a1b2c3d4" / "A1-B2-C3-D4" -> "A1:B2:C3:D4"
const normUid = s => {
  const h = String(s || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
  return (h.length < 8 || h.length > 20 || h.length % 2) ? null : h.match(/.{2}/g).join(':');
};

// ---------- Data dari master ----------
// Kejadian (k): 0 berkala, 1 mulai, 2 selesai, 3 heartbeat, 4 kartu ditolak
const openSession = d => db.prepare('SELECT * FROM sessions WHERE device_id=? AND t_out IS NULL ORDER BY id DESC LIMIT 1').get(d);
function closeSession(o, tOut, kwh, reason) {
  const k = Math.max(0, kwh || 0);
  db.prepare('UPDATE sessions SET t_out=?, kwh=?, cost=?, reason=? WHERE id=?').run(Math.max(tOut, o.t_in), k, k * tariff(), reason | 0, o.id);
}
function handleEvent(e) {
  const d = String(e.d || '').slice(0, 32); if (!d) return;
  const now = Date.now(), tMs = e.t ? e.t * 1000 : now, fresh = !e.t || Math.abs(now - tMs) < 60000;
  // buang duplikat (kirim ulang karena ACK hilang / antrean dikirim dua kali)
  const ins = db.prepare('INSERT OR IGNORE INTO seen VALUES(?,?,?,?)').run(d, e.b >>> 0, e.s >>> 0, now);
  if (ins.changes === 0) return;
  db.prepare('INSERT OR IGNORE INTO facilities VALUES(?,?,?)').run(d, d, '');
  if (fresh) last[d] = { ts: now, v: +e.v || 0, i: +e.a || 0, p: +e.w || 0 };
  const uid = String(e.u || '').toUpperCase(), ks = +e.ks || 0;
  if (e.k === 1) {                                   // mulai sesi
    const o = openSession(d); if (o) closeSession(o, tMs, o.kwh, 9);   // sesi lama tak pernah ditutup
    db.prepare('INSERT INTO sessions(uid,device_id,t_in) VALUES(?,?,?)').run(uid, d, tMs);
  } else if (e.k === 0) {                            // berkala
    db.prepare('INSERT INTO readings(device_id,ts,v,i,p) VALUES(?,?,?,?,?)').run(d, tMs, +e.v || 0, +e.a || 0, +e.w || 0);
    const o = openSession(d);
    if (o && o.uid === uid) db.prepare('UPDATE sessions SET kwh=?, cost=? WHERE id=?').run(ks, ks * tariff(), o.id);
  } else if (e.k === 2) {                            // selesai sesi
    const o = openSession(d);
    if (o && o.uid === uid) closeSession(o, tMs, ks, e.r);
    else db.prepare('INSERT INTO sessions(uid,device_id,t_in,t_out,kwh,cost,reason) VALUES(?,?,?,?,?,?,?)')
           .run(uid, d, tMs, tMs, ks, ks * tariff(), e.r | 0);
  } else if (e.k === 4 && fresh) lastRejected = { uid, dev: d, ts: now };
}

// ---------- Web ----------
const app = express();
app.use(express.json({ limit: '256kb' }));
app.use(session({ secret: process.env.SESSION_SECRET || 'ganti-rahasia-ini', resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 8 * 3600e3 } }));
app.use(express.static('public'));
const admin = (req, res, next) => req.session.uid ? next() : res.status(401).json({ error: 'Perlu login' });
const dev = (req, res, next) => req.get('X-Device-Key') === DEVICE_KEY ? next() : res.status(401).json({ error: 'key salah' });
const mask = u => u.length > 4 ? u.slice(0, 2) + '••' + u.slice(-2) : '••';

// Untuk master ESP32
app.post('/api/device/ingest', dev, (req, res) => {
  const evs = req.body && Array.isArray(req.body.events) ? req.body.events : null;
  if (!evs) return res.status(400).json({ error: 'format' });
  db.exec('BEGIN');
  try { for (const e of evs) handleEvent(e); db.exec('COMMIT'); }
  catch (err) { db.exec('ROLLBACK'); console.error('ingest gagal:', err); return res.status(500).json({ error: 'db' }); }
  res.json({ ok: true, n: evs.length });
});
app.get('/api/device/cards', dev, (_, res) =>
  res.json({ uids: db.prepare('SELECT uid FROM cards WHERE active=1 ORDER BY uid').all().map(r => r.uid) }));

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
    const l = last[f.device_id];
    const s = db.prepare(`SELECT s.*, c.name FROM sessions s LEFT JOIN cards c ON c.uid=s.uid
      WHERE s.device_id=? AND s.t_out IS NULL ORDER BY s.id DESC LIMIT 1`).get(f.device_id);
    const total = db.prepare('SELECT COALESCE(SUM(kwh),0) k FROM sessions WHERE device_id=? AND t_out IS NOT NULL').get(f.device_id).k;
    return { ...f, online: !!l && now - l.ts < 30000, v: l?.v, i: l?.i, p: l?.p, kwh: total,
      active: s && { uid: isA ? s.uid : mask(s.uid), name: isA ? s.name : undefined, since: s.t_in, kwh: s.kwh } };
  });
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const today = db.prepare('SELECT COALESCE(SUM(kwh),0) kwh, COALESCE(SUM(cost),0) cost FROM sessions WHERE COALESCE(t_out,t_in)>=?').get(d0.getTime());
  res.json({ facilities, today, tariff: tariff(), lastRejected: isA ? lastRejected : undefined });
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
  const uid = normUid(req.body.uid), { name, unit } = req.body;
  if (!uid || !name) return res.status(400).json({ error: 'UID (8-20 digit hex) dan nama wajib' });
  db.prepare(`INSERT INTO cards(uid,name,unit) VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET name=excluded.name, unit=excluded.unit`)
    .run(uid, name, unit || ''); res.json({ ok: true });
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

setInterval(() => {   // rapikan data lama
  const now = Date.now();
  db.prepare('DELETE FROM readings WHERE ts<?').run(now - 7 * 864e5);
  db.prepare('DELETE FROM seen WHERE at<?').run(now - 3 * 864e5);
}, 3600e3);

app.listen(PORT, () => console.log('Dashboard: http://localhost:' + PORT));
