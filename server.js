// Dashboard daya kost/kontrakan: Express + SQLite (node:sqlite)
// Data masuk dari master ESP32 lewat HTTP (POST /api/device/ingest), tanpa MQTT.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const express = require('express'), session = require('express-session'), bcrypt = require('bcryptjs');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const DEVICE_KEY = process.env.DEVICE_KEY || 'ganti-kunci-rahasia-ini'; // sama dengan DEVICE_KEY di config.h
const SESSION_SECRET = process.env.SESSION_SECRET || 'ganti-rahasia-ini';
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'kost.db');

const WIB_MS = 7 * 3600 * 1000, DAY_MS = 86400 * 1000, IDLE_TAIL_MS = 15 * 60 * 1000;
const DAYS_ID = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
const MONTHS_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

const wibDayStartMs = (ms = Date.now()) => Math.floor((ms + WIB_MS) / DAY_MS) * DAY_MS - WIB_MS;
const wibDateStr = ms => new Date(ms + WIB_MS).toISOString().slice(0, 10);

const REASON_LABELS = {
  0: 'Tap kartu',
  1: 'Batas 6 jam',
  2: 'Idle 15 menit',
  3: 'Daya berlebih',
  4: 'Sensor gagal',
  5: 'Mati listrik',
  9: 'Ditutup server',
};

// 1.6 & 1.7: Filter terpusat sesi valid & koreksi ekor idle (reason=2 dikurangi 15 menit)
const VALID_SESSION_SQL = 't_out IS NOT NULL AND (t_out - t_in) >= 60000 AND reason NOT IN (4, 5, 9)';
const VALID_WASH_SQL = VALID_SESSION_SQL + ' AND kwh > 0';
const effDurMs = s => Math.max(0, (s.t_out - s.t_in) - (s.reason === 2 ? IDLE_TAIL_MS : 0));

// ---------- Kualitas daya (power factor) ----------
// Paket node hanya membawa V, A, W (protocol.h tetap), jadi PF dihitung: PF = P / S, S = V × I.
// Bila master kelak mengirim field opsional `pf` (pzem.pf()), nilai terukur itu yang dipakai.
const PF_MIN_VA = 10;          // di bawah ini resolusi arus PZEM (0,001 A) membuat PF tidak bermakna
const PF_MIN_W = 3;
const PF_REF = 0.85;           // acuan cos φ (batas denda kVArh PLN golongan > 200 kVA)
const RELAY_MAX_A = 10;        // relay Songle SRD-05VDC-SL-C / batas beban node
const PQ_GAP_CAP_MS = 120000;  // jeda antar-sampel > 2 menit tidak diintegrasikan penuh
const validPf = x => (typeof x === 'number' && isFinite(x) && x > 0 && x <= 1) ? x : null;
function powerTriangle(v, i, p, pfMeas) {
  v = +v || 0; i = +i || 0; p = Math.max(0, +p || 0);
  const pm = validPf(pfMeas);
  let s = v > 0 ? v * i : 0;
  let pf = null, src = null;
  if (pm && p >= PF_MIN_W) { pf = pm; src = 'pzem'; s = p / pm; }
  else if (s >= PF_MIN_VA && p >= PF_MIN_W) { pf = Math.min(1, p / s); src = 'hitung'; }
  if (p > s) s = p;            // pembulatan PZEM: S tidak boleh lebih kecil dari P
  const q = Math.sqrt(Math.max(0, s * s - p * p));
  return {
    s: v > 0 ? +s.toFixed(2) : null,
    q: v > 0 ? +q.toFixed(2) : null,
    pf: pf === null ? null : +pf.toFixed(3),
    phi: pf === null ? null : +(Math.acos(pf) * 180 / Math.PI).toFixed(1),
    pf_src: src,
  };
}
const pfLabel = pf => pf === null || pf === undefined ? null
  : pf >= 0.95 ? 'Sangat baik' : pf >= PF_REF ? 'Baik' : pf >= 0.7 ? 'Rendah' : 'Sangat rendah';

const dbExisted = fs.existsSync(DB_FILE);
const db = new DatabaseSync(DB_FILE);
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE, hash TEXT);
CREATE TABLE IF NOT EXISTS facilities(device_id TEXT PRIMARY KEY, name TEXT, location TEXT);
CREATE TABLE IF NOT EXISTS cards(uid TEXT PRIMARY KEY, name TEXT, unit TEXT, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS sessions(id INTEGER PRIMARY KEY, uid TEXT, device_id TEXT, t_in INTEGER, t_out INTEGER,
  kwh REAL DEFAULT 0, cost REAL DEFAULT 0, reason INTEGER DEFAULT 0, t_est INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_s ON sessions(device_id, t_out);
CREATE INDEX IF NOT EXISTS ix_s_tin ON sessions(t_in);
CREATE TABLE IF NOT EXISTS readings(id INTEGER PRIMARY KEY, device_id TEXT, ts INTEGER, v REAL, i REAL, p REAL);
CREATE INDEX IF NOT EXISTS ix_r ON readings(device_id, ts);
CREATE TABLE IF NOT EXISTS seen(device_id TEXT, boot INTEGER, seq INTEGER, at INTEGER, PRIMARY KEY(device_id, boot, seq));
-- v2.2: kunci anti-duplikat ikut memakai waktu event (t). Board node baru / NVS terhapus membuat nomor boot
-- mulai lagi dari 1; tanpa t, event baru bertabrakan dengan boot lama di tabel seen dan dibuang diam-diam.
CREATE TABLE IF NOT EXISTS seen_ev(device_id TEXT, boot INTEGER, seq INTEGER, t INTEGER, at INTEGER, PRIMARY KEY(device_id, boot, seq, t));
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
INSERT OR IGNORE INTO settings VALUES('tariff','1352');
`);

// Migrasi idempotent + backup kost.db -> kost.db.bak sebelum ALTER TABLE
const sessCols = db.prepare('PRAGMA table_info(sessions)').all().map(c => c.name);
if (!sessCols.includes('t_est')) {
  if (dbExisted) {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    fs.copyFileSync(DB_FILE, DB_FILE + '.bak');
  }
  db.exec('ALTER TABLE sessions ADD COLUMN t_est INTEGER DEFAULT 0');
} else if (dbExisted && !fs.existsSync(DB_FILE + '.bak')) {
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  fs.copyFileSync(DB_FILE, DB_FILE + '.bak');
}
// Migrasi kolom pf (opsional, terisi bila master mengirim pf terukur PZEM); backup terpisah agar .bak lama tidak tertimpa
const readCols = db.prepare('PRAGMA table_info(readings)').all().map(c => c.name);
if (!readCols.includes('pf')) {
  if (dbExisted) {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const bakPf = fs.existsSync(DB_FILE + '.bak') ? DB_FILE + '.bak-pf' : DB_FILE + '.bak';
    if (!fs.existsSync(bakPf)) fs.copyFileSync(DB_FILE, bakPf);
  }
  db.exec('ALTER TABLE readings ADD COLUMN pf REAL');
}

if (!db.prepare('SELECT 1 FROM users').get()) {
  const pw = process.env.ADMIN_PASSWORD || 'admin123';
  db.prepare('INSERT INTO users(username,hash) VALUES(?,?)').run('admin', bcrypt.hashSync(pw, 10));
  console.log('Admin dibuat: admin /', pw, '(GANTI SEGERA)');
}
if (DEVICE_KEY === 'ganti-kunci-rahasia-ini' || SESSION_SECRET === 'ganti-rahasia-ini') {
  console.warn('[keamanan] DEVICE_KEY / SESSION_SECRET masih memakai nilai bawaan. Set variabel env di produksi.');
}

// Prepared statements (Aturan Wajib #5)
const st = {
  getTariff: db.prepare("SELECT v FROM settings WHERE k='tariff'"),
  setTariff: db.prepare("UPDATE settings SET v=? WHERE k='tariff'"),
  openSess: db.prepare('SELECT * FROM sessions WHERE device_id=? AND t_out IS NULL ORDER BY id DESC LIMIT 1'),
  closeSess: db.prepare('UPDATE sessions SET t_out=?, kwh=?, cost=?, reason=?, t_est=MAX(COALESCE(t_est,0),?) WHERE id=?'),
  insSeen: db.prepare('INSERT OR IGNORE INTO seen_ev VALUES(?,?,?,?,?)'),
  insFac: db.prepare('INSERT OR IGNORE INTO facilities VALUES(?,?,?)'),
  insSessOpen: db.prepare('INSERT INTO sessions(uid,device_id,t_in,t_est) VALUES(?,?,?,?)'),
  insSessClosed: db.prepare('INSERT INTO sessions(uid,device_id,t_in,t_out,kwh,cost,reason,t_est) VALUES(?,?,?,?,?,?,?,?)'),
  updSessKwh: db.prepare('UPDATE sessions SET kwh=?, cost=? WHERE id=?'),
  insReading: db.prepare('INSERT INTO readings(device_id,ts,v,i,p,pf) VALUES(?,?,?,?,?,?)'),
  activeCards: db.prepare('SELECT uid FROM cards WHERE active=1 ORDER BY uid'),
  getUser: db.prepare('SELECT * FROM users WHERE username=?'),
  allFacs: db.prepare('SELECT * FROM facilities ORDER BY device_id'),
  activeSessWithCard: db.prepare(`SELECT s.*, c.name, c.unit FROM sessions s LEFT JOIN cards c ON c.uid=s.uid
    WHERE s.device_id=? AND s.t_out IS NULL ORDER BY s.id DESC LIMIT 1`),
  totalKwhFac: db.prepare('SELECT COALESCE(SUM(kwh),0) k FROM sessions WHERE device_id=? AND t_out IS NOT NULL'),
  todaySum: db.prepare('SELECT COALESCE(SUM(kwh),0) kwh, COALESCE(SUM(cost),0) cost FROM sessions WHERE COALESCE(t_out,t_in)>=?'),
  liveReadings: db.prepare('SELECT ts,p,v,i,pf FROM readings WHERE device_id=? AND ts>? ORDER BY ts'),
  pqReadings: db.prepare('SELECT device_id,ts,p,v,i,pf FROM readings WHERE ts>=? ORDER BY device_id, ts'),
  pqReadingsByDev: db.prepare('SELECT device_id,ts,p,v,i,pf FROM readings WHERE ts>=? AND device_id=? ORDER BY ts'),
  allCards: db.prepare('SELECT * FROM cards ORDER BY name'),
  upsertCard: db.prepare('INSERT INTO cards(uid,name,unit,active) VALUES(?,?,?,1) ON CONFLICT(uid) DO UPDATE SET name=excluded.name, unit=excluded.unit, active=1'),
  patchCard: db.prepare('UPDATE cards SET active=? WHERE uid=?'),
  delCard: db.prepare('DELETE FROM cards WHERE uid=?'),
  updFac: db.prepare('UPDATE facilities SET name=?, location=? WHERE device_id=?'),
  adminSessions: db.prepare(`SELECT s.*, c.name, c.unit FROM sessions s
    LEFT JOIN cards c ON c.uid=s.uid ORDER BY s.t_in DESC LIMIT 100`),
  delOldReadings: db.prepare('DELETE FROM readings WHERE ts<?'),
  delOldSeen: db.prepare('DELETE FROM seen WHERE at<?'),
  delOldSeenEv: db.prepare('DELETE FROM seen_ev WHERE at<?'),
  // Tahap 2 prepared statements
  monthSoFar: db.prepare(`SELECT COALESCE(SUM(kwh),0) kwh, COALESCE(SUM(cost),0) cost
    FROM sessions WHERE ${VALID_SESSION_SQL} AND t_out >= ?`),
  monthSoFarByDev: db.prepare(`SELECT COALESCE(SUM(kwh),0) kwh, COALESCE(SUM(cost),0) cost
    FROM sessions WHERE ${VALID_SESSION_SQL} AND t_out >= ? AND device_id = ?`),
  dailyKwhWindow: db.prepare(`SELECT strftime('%Y-%m-%d', t_out/1000, 'unixepoch', '+7 hours') d, COALESCE(SUM(kwh),0) kwh
    FROM sessions WHERE ${VALID_SESSION_SQL} AND t_out >= ? GROUP BY d`),
  dailyKwhWindowByDev: db.prepare(`SELECT strftime('%Y-%m-%d', t_out/1000, 'unixepoch', '+7 hours') d, COALESCE(SUM(kwh),0) kwh
    FROM sessions WHERE ${VALID_SESSION_SQL} AND t_out >= ? AND device_id = ? GROUP BY d`),
  heatmapAll: db.prepare(`SELECT t_in, t_out, reason FROM sessions WHERE ${VALID_SESSION_SQL} AND t_out >= ?`),
  heatmapByDev: db.prepare(`SELECT t_in, t_out, reason FROM sessions WHERE ${VALID_SESSION_SQL} AND t_out >= ? AND device_id = ?`),
  last20Wash: db.prepare(`SELECT t_in, t_out, reason FROM sessions WHERE device_id = ? AND ${VALID_WASH_SQL} ORDER BY id DESC LIMIT 20`),
  recentReadingsSess: db.prepare('SELECT p FROM readings WHERE device_id = ? AND ts >= ? ORDER BY ts DESC LIMIT 3'),
};

const tariff = () => parseFloat(st.getTariff.get().v);
const SERVER_UP_AT = Date.now();
// shortcut: state langsung (last, lastRejected, loginAttempts, skewWarnAt) disimpan di memori proses tunggal, pindah ke SQLite/Redis jika multi-worker
const last = {};            // data langsung terakhir per fasum
let lastRejected = null;    // kartu terakhir yang ditolak alat (membantu mendaftarkan kartu)
const loginAttempts = new Map();
const skewWarnAt = {};

// "a1b2c3d4" / "A1-B2-C3-D4" -> "A1:B2:C3:D4"
const normUid = s => {
  const h = String(s || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
  return (h.length < 8 || h.length > 20 || h.length % 2) ? null : h.match(/.{2}/g).join(':');
};

// ---------- Data dari master ----------
// Kejadian (k): 0 berkala, 1 mulai, 2 selesai, 3 heartbeat, 4 kartu ditolak
const openSession = d => st.openSess.get(d);
function closeSession(o, tOut, kwh, reason, tEst = 0) {
  const k = Math.max(0, kwh || 0);
  st.closeSess.run(Math.max(tOut, o.t_in), k, k * tariff(), reason | 0, tEst ? 1 : 0, o.id);
}
// Hasil: 'ok' diproses, 'dup' duplikat (kiriman ulang), 'bad' format salah
function handleEvent(e) {
  if (!e || typeof e !== 'object') return 'bad';
  const d = String(e.d || '').slice(0, 32); if (!d) return 'bad';
  const now = Date.now(), hasT = e.t !== undefined && e.t !== null && +e.t > 0;
  const tMs = hasT ? +e.t * 1000 : now;
  // 1.2: tandai jika waktu adalah perkiraan master (te==1) atau tanpa timestamp
  const tEst = (e.te === 1 || !hasT) ? 1 : 0;
  // 1.3: log peringatan jika selisih jam > 60 detik; abaikan untuk data langsung hanya jika dari antrean > 5 menit
  const skew = hasT ? Math.abs(now - tMs) : 0;
  if (skew > 60000 && (!skewWarnAt[d] || now - skewWarnAt[d] > 60000)) {
    skewWarnAt[d] = now;
    console.warn(`[skew] ${d} selisih jam ${Math.round((now - tMs) / 1000)} dtk (t=${e.t})`);
  }
  const fresh = !hasT || skew <= 5 * 60000;

  // buang duplikat (kirim ulang karena ACK hilang / antrean dikirim dua kali)
  if (st.insSeen.run(d, e.b >>> 0, e.s >>> 0, hasT ? Math.floor(+e.t) : 0, now).changes === 0) return 'dup';
  st.insFac.run(d, d, '');

  const hasRl = e.rl !== undefined && e.rl !== null;
  const rl = hasRl ? (+e.rl ? 1 : 0) : (e.k === 3 || e.k === 2 ? 0 : 1);
  if (fresh) {
    const prev = last[d];
    const vIn = +e.v || 0;
    // 1.4: jangan timpa tegangan terakhir dengan 0 saat relay mati (rl==0)
    const v = vIn > 0 ? vIn : (rl === 0 ? (prev?.v ?? null) : null);
    const p = rl === 0 ? 0 : (+e.w || 0);
    const i = rl === 0 ? 0 : (+e.a || 0);
    const lowP = (e.k === 0 && rl === 1) ? (p < 5 ? (prev?.lowP || 0) + 1 : 0) : (e.k === 1 || e.k === 2 ? 0 : (prev?.lowP || 0));
    const pt = rl === 0 ? { s: v ? 0 : null, q: v ? 0 : null, pf: null, phi: null, pf_src: null } : powerTriangle(v, i, p, +e.pf);
    last[d] = { ts: now, rl, v, i, p, lowP, ...pt };
  }

  const uid = String(e.u || '').toUpperCase(), ks = Math.max(0, +e.ks || 0);
  if (e.k === 1) {                                   // mulai sesi
    const o = openSession(d); if (o) closeSession(o, tMs, o.kwh, 9, tEst);   // sesi lama tak pernah ditutup
    st.insSessOpen.run(uid, d, tMs, tEst);
  } else if (e.k === 0) {                            // berkala
    st.insReading.run(d, tMs, +e.v || 0, +e.a || 0, +e.w || 0, validPf(+e.pf));
    const o = openSession(d);
    if (o && o.uid === uid && ks >= (o.kwh || 0)) st.updSessKwh.run(ks, ks * tariff(), o.id);
  } else if (e.k === 2) {                            // selesai sesi
    const o = openSession(d);
    if (o && o.uid === uid) closeSession(o, tMs, ks, e.r, tEst);
    else {
      if (o) closeSession(o, tMs, o.kwh, 9, tEst);  // tutup sesi menggantung milik UID berbeda
      st.insSessClosed.run(uid, d, tMs, tMs, ks, ks * tariff(), e.r | 0, tEst);
    }
  } else if (e.k === 4 && fresh) lastRejected = { uid, dev: d, ts: now };
  return 'ok';
}

// ---------- Web ----------
const app = express();
app.use(express.json({ limit: '256kb' }));
app.use(session({ secret: SESSION_SECRET, resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 8 * 3600e3 } }));
app.use(express.static(path.join(__dirname, 'public')));

const admin = (req, res, next) => req.session.uid ? next() : res.status(401).json({ error: 'Perlu login' });
// Diagnostik koneksi master: dicatat di terminal & ditampilkan di dashboard
const masterLink = { lastAt: null, ip: null, events: 0, lastBadKeyAt: null, badKeyIp: null };
let nextIngestLog = 0, nextBadKeyLog = 0;
const ipOf = req => String(req.ip || req.socket?.remoteAddress || '?').replace(/^::ffff:/, '');
const dev = (req, res, next) => {
  const k = String(req.get('X-Device-Key') || '');
  const a = Buffer.from(k), b = Buffer.from(DEVICE_KEY);
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  masterLink.lastBadKeyAt = Date.now(); masterLink.badKeyIp = ipOf(req);
  if (Date.now() > nextBadKeyLog) {
    nextBadKeyLog = Date.now() + 30000;
    console.warn(`[master] DITOLAK 401 dari ${ipOf(req)}: DEVICE_KEY di config.h tidak sama dengan DEVICE_KEY server`);
  }
  return res.status(401).json({ error: 'key salah' });
};
const mask = u => u && u.length > 4 ? u.slice(0, 2) + '••' + u.slice(-2) : '••';

// Untuk master ESP32
app.post('/api/device/ingest', dev, (req, res) => {
  const evs = req.body && Array.isArray(req.body.events) ? req.body.events : null;
  if (!evs || evs.length > 500) return res.status(400).json({ error: 'format' });
  db.exec('BEGIN');
  const hasil = { ok: 0, dup: 0, bad: 0 };
  try { for (const e of evs) hasil[handleEvent(e) || 'ok']++; db.exec('COMMIT'); }
  catch (err) { db.exec('ROLLBACK'); console.error('ingest gagal:', err); return res.status(500).json({ error: 'db' }); }
  const first = !masterLink.lastAt;
  masterLink.lastAt = Date.now(); masterLink.ip = ipOf(req); masterLink.events += evs.length;
  if (first || Date.now() > nextIngestLog) {
    nextIngestLog = Date.now() + 60000;
    console.log(`[master] ${first ? 'TERHUBUNG' : 'aktif'}: ${evs.length} event dari ${masterLink.ip} (total ${masterLink.events} sejak server menyala)`);
  }
  if (hasil.dup || hasil.bad) {
    const e0 = evs[0] || {};
    console.warn(`[master] ${hasil.dup} event duplikat (sudah pernah tercatat) & ${hasil.bad} event rusak dibuang dari batch ${evs.length} event` +
      ` (contoh: ${e0.d} boot #${e0.b} seq ${e0.s})`);
  }
  res.json({ ok: true, n: evs.length });
});
app.get('/api/device/cards', dev, (_, res) =>
  res.json({ uids: st.activeCards.all().map(r => r.uid) }));

app.post('/api/login', async (req, res) => {
  const ip = req.ip || 'local', now = Date.now();
  const rec = loginAttempts.get(ip);
  if (rec && now < rec.resetAt && rec.count >= 5) return res.status(429).json({ error: 'Terlalu banyak percobaan, tunggu 1 menit' });
  const u = st.getUser.get(String(req.body.username || ''));
  const ok = u ? await bcrypt.compare(String(req.body.password || ''), u.hash) : false;
  if (!ok) {
    loginAttempts.set(ip, { count: (rec && now < rec.resetAt ? rec.count : 0) + 1, resetAt: now + 60000 });
    return res.status(401).json({ error: 'Username atau password salah' });
  }
  loginAttempts.delete(ip);
  req.session.uid = u.id; res.json({ ok: true });
});
app.post('/api/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get('/api/me', (req, res) => res.json({ admin: !!req.session.uid }));

// Publik (UID dimasking, nama disembunyikan; admin melihat lengkap)
app.get('/api/overview', (req, res) => {
  const isA = !!req.session.uid, now = Date.now();
  const facilities = st.allFacs.all().map(f => {
    const l = last[f.device_id];
    const s = st.activeSessWithCard.get(f.device_id);
    const total = st.totalKwhFac.get(f.device_id).k;
    return { ...f, online: !!l && now - l.ts < 30000, rl: l?.rl ?? (s ? 1 : 0), v: l?.v ?? null, i: l?.i ?? null, p: l?.p ?? null, kwh: total,
      s_va: l?.s ?? null, q_var: l?.q ?? null, pf: l?.pf ?? null, pf_src: l?.pf_src ?? null,
      active: s && { uid: isA ? s.uid : mask(s.uid), name: isA ? s.name : undefined, unit: isA ? s.unit : undefined, since: s.t_in, kwh: s.kwh } };
  });
  const today = st.todaySum.get(wibDayStartMs(now));
  res.json({ facilities, today, tariff: tariff(), lastRejected: isA ? lastRejected : undefined,
    master: { last_at: masterLink.lastAt, events: masterLink.events, bad_key_at: masterLink.lastBadKeyAt, server_up_at: SERVER_UP_AT } });
});
app.get('/api/live/:dev', (req, res) => res.json(st.liveReadings.all(req.params.dev, Date.now() - 10 * 60e3).map(r => {
  const pt = powerTriangle(r.v, r.i, r.p, r.pf);
  return { ts: r.ts, p: r.p, v: r.v, i: r.i, pf: pt.pf, s: pt.s, q: pt.q, pf_src: pt.pf_src };
})));

const recapStmts = {
  day: db.prepare("SELECT strftime('%Y-%m-%d', t_out/1000,'unixepoch','+7 hours') k, SUM(kwh) kwh, SUM(cost) cost FROM sessions WHERE t_out IS NOT NULL GROUP BY k ORDER BY k DESC LIMIT 14"),
  week: db.prepare("SELECT strftime('%Y-W%W', t_out/1000,'unixepoch','+7 hours') k, SUM(kwh) kwh, SUM(cost) cost FROM sessions WHERE t_out IS NOT NULL GROUP BY k ORDER BY k DESC LIMIT 12"),
  year: db.prepare("SELECT strftime('%Y-%m', t_out/1000,'unixepoch','+7 hours') k, SUM(kwh) kwh, SUM(cost) cost FROM sessions WHERE t_out IS NOT NULL GROUP BY k ORDER BY k DESC LIMIT 12"),
};
app.get('/api/recap/:period', (req, res) => {
  const q = recapStmts[req.params.period];
  if (!q) return res.status(400).end();
  res.json(q.all().reverse());
});

// =========================================================================
// TAHAP 2: TIGA FITUR BARU (Jalur 1)
// =========================================================================

// FITUR 1: Forecasting Tagihan Akhir Bulan (Adaptive Rolling-Window 7 Hari WIB)
app.get('/api/forecast/monthly', (req, res) => {
  const devFilter = req.query.device_id && req.query.device_id !== 'all' ? String(req.query.device_id) : null;
  res.json(computeForecast(devFilter));
});

function computeForecast(devFilter, now = Date.now()) {
  const trf = tariff();
  const wibNow = new Date(now + WIB_MS);
  const year = wibNow.getUTCFullYear(), month = wibNow.getUTCMonth(), dayOfMonth = wibNow.getUTCDate();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const days_remaining = Math.max(0, daysInMonth - dayOfMonth);

  // Awal bulan berjalan dalam epoch ms (00:00 WIB tanggal 1)
  const monthStartMs = Date.UTC(year, month, 1) - WIB_MS;
  const soFar = devFilter ? st.monthSoFarByDev.get(monthStartMs, devFilter) : st.monthSoFar.get(monthStartMs);
  const kwh_so_far = +(soFar.kwh || 0).toFixed(4);
  const cost_so_far = Math.round(kwh_so_far * trf);

  // Jendela 7 hari terakhir (hari ke-0 = 6 hari lalu [bobot 1] .. hari ke-6 = hari ini [bobot 7])
  const todayStart = wibDayStartMs(now);
  const winStartMs = todayStart - 6 * DAY_MS;
  const rows = devFilter ? st.dailyKwhWindowByDev.all(winStartMs, devFilter) : st.dailyKwhWindow.all(winStartMs);
  const byDate = new Map(rows.map(r => [r.d, +r.kwh || 0]));

  let weightedSum = 0, weightTotal = 0, window_days_used = 0;
  const daily = [];
  for (let i = 0; i < 7; i++) {
    const dMs = winStartMs + i * DAY_MS;
    const dStr = wibDateStr(dMs);
    const val = +(byDate.get(dStr) || 0).toFixed(4);
    const w = i + 1; // bobot 1..7
    weightedSum += val * w;
    weightTotal += w;
    if (val > 0) window_days_used++;
    daily.push({ date: dStr, label: dStr.slice(8, 10) + '/' + dStr.slice(5, 7), kwh: val, projected: false });
  }

  const avg_daily_weighted = weightTotal > 0 ? +(weightedSum / weightTotal).toFixed(4) : 0;
  const projected_kwh = +(kwh_so_far + avg_daily_weighted * days_remaining).toFixed(4);
  const projected_rupiah = Math.round(projected_kwh * trf);

  // Titik proyeksi harian ke depan (maks 7 hari sisa bulan) untuk grafik garis putus-putus
  const projDays = Math.min(days_remaining, 7);
  for (let j = 1; j <= projDays; j++) {
    const dStr = wibDateStr(todayStart + j * DAY_MS);
    daily.push({ date: dStr, label: dStr.slice(8, 10) + '/' + dStr.slice(5, 7), kwh: avg_daily_weighted, projected: true });
  }

  return {
    kwh_so_far,
    cost_so_far,
    avg_daily_weighted,
    days_remaining,
    projected_kwh,
    projected_rupiah,
    window_days_used,
    tariff: trf,
    day_of_month: dayOfMonth,
    days_in_month: daysInMonth,
    month_label: `${MONTHS_ID[month]} ${year}`,
    daily,
  };
}

// FITUR 5: Kualitas Daya — Power Factor & Proyeksi Daya Aktif (P, kWh) vs Daya Semu (S, kVAh)
// Integrasi trapesium-kiri per perangkat: tiap sampel berlaku sampai sampel berikutnya (maks 2 menit).
function integrateReadings(rows, bucketMs, sinceMs) {
  const out = { ep: 0, es: 0, eLowMs: 0, eLoadMs: 0, pfMin: null, pfMax: null, nLoad: 0, n: rows.length,
    buckets: new Map(), days: new Map(), src: new Set() };
  for (let k = 0; k < rows.length; k++) {
    const r = rows[k], nx = rows[k + 1];
    const sameDev = nx && nx.device_id === r.device_id;
    const dt = Math.min(PQ_GAP_CAP_MS, sameDev ? Math.max(0, nx.ts - r.ts) : 5000);
    const pt = powerTriangle(r.v, r.i, r.p, r.pf);
    const p = Math.max(0, +r.p || 0), s = pt.s || 0;
    const b = Math.floor((r.ts - sinceMs) / bucketMs);
    let bk = out.buckets.get(b);
    if (!bk) out.buckets.set(b, bk = { devs: new Map() });
    let bd = bk.devs.get(r.device_id);
    if (!bd) bk.devs.set(r.device_id, bd = { p: 0, s: 0, n: 0, pfMin: null });
    bd.p += p; bd.s += s; bd.n++;
    if (pt.pf === null) continue;           // idle / relay mati: tidak masuk statistik PF
    out.src.add(pt.pf_src);
    if (bd.pfMin === null || pt.pf < bd.pfMin) bd.pfMin = pt.pf;
    out.nLoad++;
    out.ep += p * dt; out.es += s * dt; out.eLoadMs += dt;
    if (pt.pf < PF_REF) out.eLowMs += dt;
    if (out.pfMin === null || pt.pf < out.pfMin) out.pfMin = pt.pf;
    if (out.pfMax === null || pt.pf > out.pfMax) out.pfMax = pt.pf;
    const day = wibDateStr(r.ts);
    let dd = out.days.get(day);
    if (!dd) out.days.set(day, dd = { ep: 0, es: 0 });
    dd.ep += p * dt; dd.es += s * dt;
  }
  return out;
}

const pqRefCache = new Map();   // cache integrasi 7 hari (30 dtk) agar polling 5 dtk tetap ringan
app.get('/api/power-quality', (req, res) => {
  const now = Date.now();
  const hours = Math.min(168, Math.max(1, parseInt(req.query.hours, 10) || 24));
  const devFilter = req.query.device_id && req.query.device_id !== 'all' ? String(req.query.device_id) : null;
  const bucketMs = hours <= 1 ? 60e3 : hours <= 6 ? 5 * 60e3 : hours <= 24 ? 15 * 60e3 : 2 * 3600e3;
  const sinceMs = now - hours * 3600e3;

  // 1) Jendela tampilan (grafik P vs S + statistik PF)
  const rows = devFilter ? st.pqReadingsByDev.all(sinceMs, devFilter) : st.pqReadings.all(sinceMs);
  const win = integrateReadings(rows, bucketMs, sinceMs);
  const series = [];
  const nB = Math.ceil((now - sinceMs) / bucketMs);
  for (let b = 0; b < nB; b++) {
    const bk = win.buckets.get(b);
    const ts = sinceMs + b * bucketMs;
    if (!bk) { series.push({ ts, p: null, s: null, q: null, pf: null, pf_min: null }); continue; }
    let p = 0, s = 0, pfMin = null;
    for (const bd of bk.devs.values()) {      // jumlah rata-rata per perangkat = beban gabungan
      p += bd.p / bd.n; s += bd.s / bd.n;
      if (bd.pfMin !== null && (pfMin === null || bd.pfMin < pfMin)) pfMin = bd.pfMin;
    }
    if (s < p) s = p;
    const pf = s >= PF_MIN_VA && p >= PF_MIN_W ? +(p / s).toFixed(3) : null;
    series.push({ ts, p: +p.toFixed(1), s: +s.toFixed(1), q: +Math.sqrt(Math.max(0, s * s - p * p)).toFixed(1), pf, pf_min: pfMin });
  }
  const pfWin = win.es > 0 ? +(win.ep / win.es).toFixed(3) : null;

  // 2) Referensi 7 hari (jendela yang sama dengan proyeksi tagihan) untuk konversi kWh -> kVAh
  const todayStart = wibDayStartMs(now);
  const refKey = (devFilter || 'all') + ':' + todayStart;
  const cached = pqRefCache.get(refKey);
  const ref = hours === 168 ? win : (cached && now - cached.at < 30000) ? cached.ref : integrateReadings(
    devFilter ? st.pqReadingsByDev.all(todayStart - 6 * DAY_MS, devFilter) : st.pqReadings.all(todayStart - 6 * DAY_MS),
    DAY_MS, todayStart - 6 * DAY_MS);
  if (hours !== 168 && !(cached && now - cached.at < 30000)) {
    if (pqRefCache.size > 50) pqRefCache.clear();
    pqRefCache.set(refKey, { at: now, ref });
  }
  const pfRef = ref.es > 0 ? +(ref.ep / ref.es).toFixed(4) : null;
  const toKvah = (kwh, pf) => (pf ? +(kwh / pf).toFixed(4) : null);
  const toKvarh = (kwh, kvah) => (kvah === null ? null : +Math.sqrt(Math.max(0, kvah * kvah - kwh * kwh)).toFixed(4));

  const fc = computeForecast(devFilter, now);
  const daily = fc.daily.map(d => {
    const dd = !d.projected ? ref.days.get(d.date) : null;
    const pfDay = dd && dd.es > 0 ? +(dd.ep / dd.es).toFixed(3) : null;
    const pfUse = pfDay ?? pfRef;
    const kvah = toKvah(d.kwh, pfUse);
    return { ...d, pf: pfDay, pf_used: pfUse, kvah, kvarh: toKvarh(d.kwh, kvah) };
  });
  const projKvah = toKvah(fc.projected_kwh, pfRef);
  const soFarKvah = toKvah(fc.kwh_so_far, pfRef);

  // 3) Kondisi langsung per perangkat
  const live = st.allFacs.all()
    .filter(f => !devFilter || f.device_id === devFilter)
    .map(f => {
      const l = last[f.device_id];
      const online = !!l && now - l.ts < 30000;
      return {
        device_id: f.device_id, name: f.name, online, rl: l?.rl ?? 0,
        v: l?.v ?? null, i: l?.i ?? null, p: l?.p ?? null, s: l?.s ?? null, q: l?.q ?? null,
        pf: l?.pf ?? null, phi: l?.phi ?? null, pf_src: l?.pf_src ?? null, pf_label: pfLabel(l?.pf),
        load_pct: l?.i != null ? +Math.min(100, (l.i / RELAY_MAX_A) * 100).toFixed(1) : null,
      };
    });

  res.json({
    device_id: devFilter || 'all',
    hours,
    bucket_min: bucketMs / 60e3,
    pf_ref_threshold: PF_REF,
    relay_max_a: RELAY_MAX_A,
    pf_source: win.src.has('pzem') ? (win.src.has('hitung') ? 'campuran' : 'pzem') : (win.src.size ? 'hitung' : null),
    window: {
      samples: win.n,
      loaded_samples: win.nLoad,
      loaded_minutes: +(win.eLoadMs / 60e3).toFixed(1),
      pf_weighted: pfWin,
      pf_label: pfLabel(pfWin),
      pf_min: win.pfMin,
      pf_max: win.pfMax,
      pct_below_ref: win.eLoadMs > 0 ? +((win.eLowMs / win.eLoadMs) * 100).toFixed(1) : null,
      kwh: +(win.ep / 3.6e9).toFixed(4),            // W·ms -> kWh
      kvah: +(win.es / 3.6e9).toFixed(4),
      kvarh: +Math.sqrt(Math.max(0, (win.es / 3.6e9) ** 2 - (win.ep / 3.6e9) ** 2)).toFixed(4),
    },
    series,
    live,
    projection: {
      month_label: fc.month_label,
      tariff: fc.tariff,
      days_remaining: fc.days_remaining,
      pf_ref_7d: pfRef,
      pf_ref_label: pfLabel(pfRef),
      ref_loaded_minutes: +(ref.eLoadMs / 60e3).toFixed(1),
      kwh_so_far: fc.kwh_so_far,
      kvah_so_far: soFarKvah,
      kvarh_so_far: toKvarh(fc.kwh_so_far, soFarKvah),
      projected_kwh: fc.projected_kwh,
      projected_kvah: projKvah,
      projected_kvarh: toKvarh(fc.projected_kwh, projKvah),
      projected_rupiah: fc.projected_rupiah,
      daily,
    },
  });
});

// FITUR 3: Heatmap Jam Sibuk Fasum (7 Hari x 24 Jam WIB)
app.get('/api/heatmap/peak-hours', (req, res) => {
  const weeks = Math.min(52, Math.max(1, parseInt(req.query.weeks, 10) || 4));
  const devFilter = req.query.device_id && req.query.device_id !== 'all' ? String(req.query.device_id) : null;
  const sinceMs = Date.now() - weeks * 7 * DAY_MS;

  const sessions = devFilter ? st.heatmapByDev.all(sinceMs, devFilter) : st.heatmapAll.all(sinceMs);
  const counts = Array.from({ length: 7 }, () => Array(24).fill(0));

  for (const s of sessions) {
    const dur = effDurMs(s);
    if (dur <= 0) continue;
    const tEnd = s.t_in + dur;
    const bStart = Math.floor((s.t_in + WIB_MS) / 3600000);
    const bEnd = Math.floor((Math.max(s.t_in, tEnd - 1) + WIB_MS) / 3600000);
    const capEnd = Math.min(bEnd, bStart + 12); // batas wajar 1 sesi
    for (let b = bStart; b <= capEnd; b++) {
      const dow = (Math.floor(b / 24) + 3) % 7; // 0=Senin .. 6=Minggu
      const hr = ((b % 24) + 24) % 24;
      counts[dow][hr]++;
    }
  }

  let max_count = 0, busiest = null, quietActive = null;
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const c = counts[d][h];
      if (c > max_count) {
        max_count = c;
        busiest = { day_index: d, day: DAYS_ID[d], hour: h, count: c, label: `${DAYS_ID[d]} ${String(h).padStart(2, '0')}:00 (${c} pemakaian)` };
      }
      if (h >= 6 && h <= 22 && (quietActive === null || c < quietActive.count)) {
        quietActive = { day_index: d, day: DAYS_ID[d], hour: h, count: c, label: `${DAYS_ID[d]} ${String(h).padStart(2, '0')}:00 (${c} pemakaian)` };
      }
    }
  }

  const matrix = counts.map(row => row.map(c => ({
    count: c,
    norm: max_count > 0 ? +(c / max_count).toFixed(4) : 0,
  })));

  res.json({
    weeks,
    device_id: devFilter || 'all',
    total_sessions: sessions.length,
    max_count,
    days: DAYS_ID,
    matrix,
    busiest: max_count > 0 ? busiest : null,
    quietest: max_count > 0 ? quietActive : null,
  });
});

// FITUR 4: Live Availability & Estimasi Selesai
app.get('/api/availability', (req, res) => {
  const isA = !!req.session.uid, now = Date.now();
  const list = st.allFacs.all().map(f => {
    const l = last[f.device_id];
    const online = !!l && (now - l.ts < 30000);
    const s = st.activeSessWithCard.get(f.device_id);
    const hist = st.last20Wash.all(f.device_id);

    const avgDurMs = hist.length >= 3
      ? hist.reduce((acc, r) => acc + effDurMs(r), 0) / hist.length
      : 60 * 60 * 1000; // fallback 60 menit bila < 3 sesi valid
    const avg_duration_min = Math.round(avgDurMs / 60000);

    if (!s) {
      return {
        device_id: f.device_id,
        name: f.name,
        location: f.location || '',
        status: 'Kosong',
        since: null,
        est_selesai: null,
        remaining_seconds: null,
        avg_duration_min,
        likely_done: false,
        online,
        p: l?.p ?? null,
        v: l?.v ?? null,
        pf: l?.pf ?? null,
        s_va: l?.s ?? null,
        sample_count: hist.length,
      };
    }

    const est_selesai = Math.round(s.t_in + avgDurMs);
    const remaining_seconds = Math.floor((est_selesai - now) / 1000);

    // Deteksi kemungkinan sudah selesai: daya langsung < 5W selama beberapa pembacaan
    let likely_done = false;
    if (l && l.p !== null && l.p < 5 && (l.lowP || 0) >= 3) {
      likely_done = true;
    } else if (!l || (l.p !== null && l.p < 5)) {
      const rec = st.recentReadingsSess.all(f.device_id, s.t_in);
      if (rec.length >= 3 && rec.every(r => r.p < 5)) likely_done = true;
    }

    return {
      device_id: f.device_id,
      name: f.name,
      location: f.location || '',
      status: 'Terpakai',
      since: s.t_in,
      est_selesai,
      remaining_seconds,
      avg_duration_min,
      likely_done,
      online,
      p: l?.p ?? null,
      v: l?.v ?? null,
      pf: l?.pf ?? null,
      s_va: l?.s ?? null,
      kwh: s.kwh || 0,
      uid: isA ? s.uid : mask(s.uid),
      user: isA ? (s.name || s.uid) : mask(s.uid),
      unit: isA ? (s.unit || '') : undefined,
      sample_count: hist.length,
    };
  });
  res.json(list);
});

// Admin
app.get('/api/admin/cards', admin, (_, res) => res.json(st.allCards.all()));
app.post('/api/admin/cards', admin, (req, res) => {
  const uid = normUid(req.body.uid), name = String(req.body.name || '').trim(), unit = String(req.body.unit || '').trim();
  if (!uid || !name || !unit) return res.status(400).json({ error: 'UID (8-20 digit hex), nama, dan kamar/unit wajib diisi' });
  st.upsertCard.run(uid, name, unit);
  if (lastRejected && lastRejected.uid === uid) lastRejected = null;
  res.json({ ok: true });
});
app.patch('/api/admin/cards/:uid', admin, (req, res) => {
  st.patchCard.run(req.body.active ? 1 : 0, req.params.uid); res.json({ ok: true });
});
app.delete('/api/admin/cards/:uid', admin, (req, res) => { st.delCard.run(req.params.uid); res.json({ ok: true }); });
app.put('/api/admin/facilities/:dev', admin, (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Nama fasum wajib diisi' });
  st.updFac.run(name, String(req.body.location || '').trim(), req.params.dev); res.json({ ok: true });
});
app.put('/api/admin/tariff', admin, (req, res) => {
  const t = parseFloat(req.body.tariff); if (!(t > 0)) return res.status(400).json({ error: 'Tarif tidak valid' });
  st.setTariff.run(String(t)); res.json({ ok: true });
});
app.get('/api/admin/sessions', admin, (_, res) => res.json(st.adminSessions.all().map(s => ({
  ...s, reason_label: REASON_LABELS[s.reason] || `Kode ${s.reason}`
}))));

// 1.8: Perpanjang retensi seen dari 3 hari ke 14 hari agar replay antrean SD tidak membuat sesi ganda
function cleanOldData() {
  const now = Date.now();
  st.delOldReadings.run(now - 7 * DAY_MS);
  st.delOldSeen.run(now - 14 * DAY_MS);
  st.delOldSeenEv.run(now - 14 * DAY_MS);
  for (const [ip, rec] of loginAttempts) if (now > rec.resetAt) loginAttempts.delete(ip);
}
cleanOldData();
setInterval(cleanOldData, 3600e3).unref();

if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log('Dashboard: http://localhost:' + PORT);
    // Tampilkan IP laptop agar mudah dicocokkan dengan SERVER_URL di config.h master
    const ips = Object.values(require('node:os').networkInterfaces()).flat()
      .filter(n => n && n.family === 'IPv4' && !n.internal).map(n => n.address);
    for (const ip of ips) console.log(`  SERVER_URL untuk master: "http://${ip}:${PORT}"`);
    console.log('  Menunggu data dari master... (baris [master] TERHUBUNG muncul saat data pertama masuk)');
  });
}

module.exports = { app, db, last, handleEvent, VALID_SESSION_SQL, VALID_WASH_SQL, effDurMs, REASON_LABELS, wibDayStartMs, powerTriangle, PF_REF };
