// Skrip seed data demo realistis 4 minggu untuk sidang Capstone
// Jalankan manual: node scripts/seed-demo.js [--clean] [--active]
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const WIB_MS = 7 * 3600 * 1000;
const DAY_MS = 86400 * 1000;
const args = process.argv.slice(2);
const cleanFirst = args.includes('--clean');
const withActive = args.includes('--active');

const dbPath = path.resolve(__dirname, '..', process.env.DB_FILE || 'kost.db');
const db = new DatabaseSync(dbPath);
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
const bakPath = dbPath + '.bak';
if (!fs.existsSync(bakPath)) {
  fs.copyFileSync(dbPath, bakPath);
  console.log('Backup dibuat:', bakPath);
}

const cols = db.prepare('PRAGMA table_info(sessions)').all().map(c => c.name);
if (!cols.includes('t_est')) db.exec('ALTER TABLE sessions ADD COLUMN t_est INTEGER DEFAULT 0');

const tariffRow = db.prepare("SELECT v FROM settings WHERE k='tariff'").get();
const tariff = tariffRow ? parseFloat(tariffRow.v) : 1352;

const cards = [
  ['05:84:1C:09:A7:E1:00', 'Edra', 'K-101', 1],
  ['04:09:4D:5A:69:77:80', 'Bisma', 'K-102', 1],
  ['A1:B2:C3:D4:01:03', 'Sari', 'K-103', 1],
  ['A1:B2:C3:D4:01:04', 'Rizky', 'K-104', 1],
  ['A1:B2:C3:D4:02:01', 'Dimas', 'K-201', 1],
  ['A1:B2:C3:D4:02:02', 'Nadia', 'K-202', 1],
];

const facs = [
  ['fasum1', 'Mesin Cuci Lt. 1', 'Area Cuci Belakang'],
  ['fasum2', 'Mesin Cuci Lt. 2', 'Balkon Jemur Lt. 2'],
];

// PRNG deterministik agar hasil demo konsisten
let seed = 20261022;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

db.exec('BEGIN');
try {
  if (cleanFirst) {
    db.prepare('DELETE FROM sessions WHERE t_out IS NOT NULL AND (t_out - t_in) < 60000').run();
  }
  const insCard = db.prepare(`INSERT INTO cards(uid,name,unit,active) VALUES(?,?,?,?)
    ON CONFLICT(uid) DO UPDATE SET name=excluded.name, unit=CASE WHEN cards.unit='' THEN excluded.unit ELSE cards.unit END`);
  for (const c of cards) insCard.run(...c);

  const insFac = db.prepare(`INSERT INTO facilities(device_id,name,location) VALUES(?,?,?)
    ON CONFLICT(device_id) DO UPDATE SET name=CASE WHEN facilities.name=facilities.device_id THEN excluded.name ELSE facilities.name END,
    location=CASE WHEN facilities.location='' THEN excluded.location ELSE facilities.location END`);
  for (const f of facs) insFac.run(...f);

  // Hapus seed demo lama jika dijalankan ulang (ditandai detik milidetik .777)
  db.prepare('DELETE FROM sessions WHERE (t_in % 1000) = 777').run();

  const insSess = db.prepare('INSERT INTO sessions(uid,device_id,t_in,t_out,kwh,cost,reason,t_est) VALUES(?,?,?,?,?,?,?,?)');
  const now = Date.now();

  // Pembacaan demo ditandai ts % 1000 = 777 (sama dengan penanda sesi demo) agar mudah dihapus
  db.prepare('DELETE FROM readings WHERE (ts % 1000) = 777').run();
  const insReadDemo = db.prepare('INSERT INTO readings(device_id,ts,v,i,p) VALUES(?,?,?,?,?)');
  // Profil siklus mesin cuci tabung atas (motor induksi): PF berubah per fase
  // isi air (katup) -> cuci/agitasi -> buang air (pompa) -> peras (spin) -> [ekor idle 15 mnt bila reason=2]
  const washPhase = f => f < 0.12 ? { p: [9, 15], pf: [0.42, 0.52] }
    : f < 0.65 ? { p: [250, 380], pf: [0.62, 0.78] }
      : f < 0.75 ? { p: [40, 70], pf: [0.50, 0.60] }
        : { p: [300, 420], pf: [0.82, 0.90] };
  const lerp = ([a, b]) => a + rand() * (b - a);
  function seedWashReadings(dev, tIn, washMin, idleTail) {
    if (tIn < now - 7 * DAY_MS) return 0;           // server hanya menyimpan pembacaan 7 hari
    let n = 0;
    for (let m = 0; m < washMin; m++) {
      const ph = washPhase(m / washMin);
      const v = +(219 + rand() * 6).toFixed(1);
      const p = +lerp(ph.p).toFixed(1);
      const pf = lerp(ph.pf);
      insReadDemo.run(dev, tIn + m * 60000, v, +(p / (v * pf)).toFixed(3), p);
      n++;
    }
    if (idleTail) {
      for (let m = washMin; m < washMin + 15; m += 3) {
        insReadDemo.run(dev, tIn + m * 60000, +(221 + rand() * 3).toFixed(1), 0.011, +(1 + rand()).toFixed(1));
        n++;
      }
    }
    return n;
  }
  let nRead = 0;
  const todayWibStart = Math.floor((now + WIB_MS) / DAY_MS) * DAY_MS - WIB_MS;

  // Pola jam sibuk (Senin=0 .. Minggu=6)
  const weekdayHours = [7, 8, 18, 19, 19, 20, 20, 21];
  const weekendHours = [7, 8, 8, 9, 9, 10, 16, 18, 19, 19, 20, 20, 21];

  let count = 0;
  for (let d = 27; d >= 0; d--) {
    const dayStart = todayWibStart - d * DAY_MS;
    const dow = (Math.floor((dayStart + WIB_MS) / DAY_MS) + 3) % 7; // 0=Sen .. 6=Min
    const isWeekend = dow >= 5;
    const nSessions = isWeekend ? 4 + Math.floor(rand() * 3) : 2 + Math.floor(rand() * 3);
    const pool = isWeekend ? weekendHours : weekdayHours;

    for (let s = 0; s < nSessions; s++) {
      const hr = pool[(s * 2 + Math.floor(rand() * pool.length)) % pool.length];
      const min = Math.floor(rand() * 45);
      const tIn = dayStart + (hr * 3600 + min * 60) * 1000 + 777;
      if (tIn >= now - 40 * 60000) continue; // jangan melewati waktu sekarang

      const washMin = 34 + Math.floor(rand() * 24); // 34..57 menit cuci aktif
      const isIdleReason = rand() < 0.18;           // 18% selesai karena idle 15 menit (reason=2)
      const reason = isIdleReason ? 2 : 0;
      const totalDurMs = (washMin + (isIdleReason ? 15 : 0)) * 60 * 1000;
      const tOut = tIn + totalDurMs;
      if (tOut >= now - 60000) continue;

      const kwh = +(0.16 + (washMin / 50) * 0.18 + rand() * 0.05).toFixed(4);
      const cost = +(kwh * tariff).toFixed(2);
      const card = cards[Math.floor(rand() * cards.length)];
      const dev = rand() < 0.62 ? 'fasum1' : 'fasum2';
      const tEst = rand() < 0.08 ? 1 : 0;

      insSess.run(card[0], dev, tIn, tOut, kwh, cost, reason, tEst);
      nRead += seedWashReadings(dev, tIn, washMin, isIdleReason);
      count++;
    }
  }

  // Tambah pembacaan langsung (readings) 10 menit terakhir untuk grafik live
  const insRead = db.prepare('INSERT INTO readings(device_id,ts,v,i,p) VALUES(?,?,?,?,?)');
  for (let m = 9; m >= 0; m--) {
    const ts = now - m * 60 * 1000 - (now % 1000) + 777;
    const v = +(221 + rand() * 3).toFixed(1);
    const idle = withActive && m < 3;
    const p1 = idle ? +(2.1 + rand() * 1.5).toFixed(1) : +(310 + rand() * 65).toFixed(1);
    // fase agitasi lalu peras: PF naik dari ~0,7 ke ~0,86 (beban induktif motor)
    const pf1 = idle ? 0.3 : (m > 4 ? 0.66 + rand() * 0.1 : 0.82 + rand() * 0.07);
    const i1 = +(p1 / (v * pf1)).toFixed(3);
    insRead.run('fasum1', ts, v, i1, p1);
    nRead++;
  }

  if (withActive) {
    db.prepare('DELETE FROM sessions WHERE t_out IS NULL AND (t_in % 1000) = 777').run();
    const tInAct = now - 38 * 60 * 1000 - (now % 1000) + 777;
    const kwhAct = 0.215;
    insSess.run(cards[1][0], 'fasum2', tInAct, null, kwhAct, +(kwhAct * tariff).toFixed(2), 0, 0);
    // 4 pembacaan terakhir < 5W di fasum2 untuk menguji indikator "Kemungkinan sudah selesai"
    // pembacaan sesi aktif fasum2 (38 mnt) dengan PF realistis, lalu 4 pembacaan terakhir < 5W
    for (let m = 37; m >= 1; m--) {
      const ph = washPhase(1 - m / 38);
      const v = +(220 + rand() * 4).toFixed(1), p = +lerp(ph.p).toFixed(1), pf = lerp(ph.pf);
      insRead.run('fasum2', now - m * 60000 - (now % 1000) + 777, v, +(p / (v * pf)).toFixed(3), p);
      nRead++;
    }
    for (let k = 4; k >= 1; k--) {
      insRead.run('fasum2', now - k * 2000 - (now % 1000) + 777, 222.4, 0.015, 3.2);
    }
  }

  db.exec('COMMIT');
  console.log(`Seed selesai: ${count} sesi valid ditambahkan (4 minggu terakhir)${withActive ? ' + 1 sesi aktif di fasum2' : ''}, ${nRead} pembacaan V/I/P dengan PF realistis.`);
} catch (err) {
  db.exec('ROLLBACK');
  console.error('Seed gagal:', err);
  process.exit(1);
}
