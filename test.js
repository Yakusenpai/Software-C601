const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');

// Gunakan salinan kost.db di folder temp agar pengujian tidak mengotori kost.db utama
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kost-test-'));
const srcDb = path.join(__dirname, 'kost.db');
const testDb = path.join(tmpDir, 'kost.db');
fs.copyFileSync(srcDb, testDb);
if (fs.existsSync(srcDb + '-wal')) fs.copyFileSync(srcDb + '-wal', testDb + '-wal');
if (fs.existsSync(srcDb + '-shm')) fs.copyFileSync(srcDb + '-shm', testDb + '-shm');

process.env.DB_FILE = testDb;
const { app, db, last, handleEvent, VALID_SESSION_SQL, VALID_WASH_SQL, effDurMs, REASON_LABELS, wibDayStartMs, powerTriangle, PF_REF } = require('./server.js');

let srv, baseUrl;
test.before(async () => {
  await new Promise(resolve => {
    srv = app.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${srv.address().port}`;
      resolve();
    });
  });
});
test.after(() => srv && srv.close());

async function getJson(urlPath) {
  const res = await fetch(baseUrl + urlPath);
  assert.equal(res.status, 200, `GET ${urlPath} harus HTTP 200`);
  return res.json();
}

test('Aturan 3 & P0 1.2: Migrasi DB membuat kost.db.bak dan kolom t_est tanpa menghapus data lama', () => {
  assert.ok(fs.existsSync(testDb + '.bak'), 'kost.db.bak harus dibuat sebelum migrasi');
  const cols = db.prepare('PRAGMA table_info(sessions)').all().map(c => c.name);
  assert.ok(cols.includes('t_est'), 'sessions harus memiliki kolom t_est');
  const count = db.prepare('SELECT COUNT(*) c FROM sessions').get().c;
  assert.equal(count, 47, '47 sesi lama harus tetap utuh setelah migrasi');
});

test('P0 1.1: Peta alasan sesi berakhir mencakup kode 0-5 dan 9', () => {
  for (const code of [0, 1, 2, 3, 4, 5, 9]) {
    assert.ok(REASON_LABELS[code] && REASON_LABELS[code].length > 0, `Kode ${code} wajib punya label`);
  }
});

test('P0 1.2, 1.3, 1.4: handleEvent mengelola te, rl, fresh (<=5m), dan v=0 saat heartbeat', () => {
  const nowSec = Math.floor(Date.now() / 1000);

  // 1) Heartbeat awal tanpa pembacaan tegangan sebelumnya -> v harus null (bukan 0)
  handleEvent({ d: 'fasum_uji', b: 10, s: 1, t: nowSec, te: 0, k: 3, r: 0, u: '', rl: 0, v: 0, a: 0, w: 0, ks: 0 });
  assert.equal(last['fasum_uji'].v, null, 'Tegangan awal saat idle heartbeat harus null (ditampilkan "-")');
  assert.equal(last['fasum_uji'].rl, 0);

  // 2) Mulai sesi dengan te=1 dan selisih jam 120 detik (>60s tapi <=5m -> masih fresh!)
  const skewedSec = nowSec - 120;
  handleEvent({ d: 'fasum_uji', b: 10, s: 2, t: skewedSec, te: 1, k: 1, r: 0, u: 'AA:BB:CC:DD', rl: 1, v: 221.5, a: 1.5, w: 330, ks: 0.01 });
  assert.equal(last['fasum_uji'].v, 221.5, 'Event dengan selisih 120 dtk (<=5m) tetap memperbarui last[d]');
  assert.ok(Date.now() - last['fasum_uji'].ts < 5000, 'last[d].ts memakai waktu penerimaan server');

  const openSess = db.prepare("SELECT * FROM sessions WHERE device_id='fasum_uji' AND t_out IS NULL").get();
  assert.ok(openSess, 'Sesi harus terbuka');
  assert.equal(openSess.t_est, 1, 'te=1 harus disimpan sebagai t_est=1');

  // 3) Selesai sesi (reason=2 idle)
  handleEvent({ d: 'fasum_uji', b: 10, s: 3, t: nowSec, te: 0, k: 2, r: 2, u: 'AA:BB:CC:DD', rl: 0, v: 0, a: 0, w: 0, ks: 0.25 });
  assert.equal(last['fasum_uji'].v, 221.5, 'Selesai sesi dengan rl=0, v=0 tidak boleh menimpa tegangan 221.5 V');

  // 4) Heartbeat berikutnya saat idle (rl=0, v=0) tidak boleh menimpa 221.5 V dengan 0
  handleEvent({ d: 'fasum_uji', b: 10, s: 4, t: nowSec, te: 0, k: 3, r: 0, u: '', rl: 0, v: 0, a: 0, w: 0, ks: 0 });
  assert.equal(last['fasum_uji'].v, 221.5, 'Heartbeat saat idle tidak boleh menimpa tegangan terakhir');

  // 5) Event dari antrean SD lama (selisih 10 menit > 5 menit) diabaikan untuk last[d] tapi masuk DB
  const oldSec = nowSec - 600;
  handleEvent({ d: 'fasum_uji', b: 10, s: 5, t: oldSec, te: 0, k: 0, r: 0, u: 'AA:BB:CC:DD', rl: 1, v: 199.0, a: 2.0, w: 400, ks: 0.30 });
  assert.equal(last['fasum_uji'].v, 221.5, 'Event antrean >5 menit tidak boleh menimpa last[d]');
});

test('P0 1.5: Aset vendor Chart.js 4.4.3 dan IBM Plex tersedia secara lokal untuk mode tanpa internet', () => {
  const vendorDir = path.join(__dirname, 'public', 'vendor');
  assert.ok(fs.existsSync(path.join(vendorDir, 'chart.umd.min.js')), 'chart.umd.min.js harus ada');
  assert.ok(fs.existsSync(path.join(vendorDir, 'ibm-plex.css')), 'ibm-plex.css harus ada');
  const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
  assert.ok(!html.includes('https://fonts.googleapis.com'), 'index.html tidak boleh memuat Google Fonts dari internet');
  assert.ok(!html.includes('https://cdn.jsdelivr.net'), 'index.html tidak boleh memuat Chart.js dari CDN');
});

test('P1 1.6 & 1.7: Filter sesi valid & koreksi ekor idle 15 menit', () => {
  const validOrig = db.prepare(`SELECT COUNT(*) c FROM sessions WHERE device_id='fasum1' AND ${VALID_SESSION_SQL}`).get().c;
  const washOrig = db.prepare(`SELECT COUNT(*) c FROM sessions WHERE device_id='fasum1' AND ${VALID_WASH_SQL}`).get().c;
  assert.equal(validOrig, 3, 'Hanya 3 sesi asli di fasum1 yang memenuhi kriteria sesi valid');
  assert.equal(washOrig, 1, 'Hanya 1 sesi asli di fasum1 yang memenuhi kriteria sesi cuci valid (kwh > 0)');

  assert.equal(effDurMs({ t_in: 0, t_out: 45 * 60000, reason: 2 }), 30 * 60000);
  assert.equal(effDurMs({ t_in: 0, t_out: 10 * 60000, reason: 2 }), 0);
  assert.equal(effDurMs({ t_in: 0, t_out: 45 * 60000, reason: 0 }), 45 * 60000);
});

test('Tahap 2 Fitur 1: GET /api/forecast/monthly menghitung rata-rata tertimbang 1..7 dengan benar', async () => {
  const todayStart = wibDayStartMs(Date.now());
  // Tambah sesi valid hari ini (bobot 7) sebesar 1.4 kWh
  db.prepare('INSERT INTO sessions(uid,device_id,t_in,t_out,kwh,cost,reason) VALUES(?,?,?,?,?,?,?)')
    .run('05:84:1C:09:A7:E1:00', 'fasum1', todayStart + 3600e3, todayStart + 7200e3, 1.4, 1.4 * 1352, 0);

  const fc = await getJson('/api/forecast/monthly');
  for (const k of ['kwh_so_far', 'cost_so_far', 'avg_daily_weighted', 'days_remaining', 'projected_kwh', 'projected_rupiah', 'window_days_used', 'tariff']) {
    assert.ok(k in fc, `Respons forecast wajib memiliki field ${k}`);
    assert.equal(typeof fc[k], 'number', `Field ${k} harus berupa angka`);
  }
  assert.ok(fc.kwh_so_far >= 1.4);
  assert.ok(fc.avg_daily_weighted >= (1.4 * 7) / 28 - 0.001);
  assert.equal(fc.projected_rupiah, Math.round(fc.projected_kwh * fc.tariff));
});

test('Tahap 2 Fitur 3: GET /api/heatmap/peak-hours menghitung sesi lintas jam & koreksi idle reason=2', async () => {
  // Bersihkan sesi buatan dan masukkan 1 sesi dengan reason=2 dari 10:15 WIB s.d. 11:20 WIB (65 menit total -> durasi efektif 50 menit: 10:15 s.d. 11:05 WIB, melewati jam 10 dan jam 11!)
  const todayStart = wibDayStartMs(Date.now());
  const tIn = todayStart + (10 * 60 + 15) * 60000;
  const tOut = todayStart + (11 * 60 + 20) * 60000; // jika dikurangi 15m idle -> 11:05 WIB (masih menyentuh jam 10 dan jam 11, tapi tidak jam 12)
  db.prepare('INSERT INTO sessions(uid,device_id,t_in,t_out,kwh,cost,reason) VALUES(?,?,?,?,?,?,?)')
    .run('05:84:1C:09:A7:E1:00', 'fasum_hm', tIn, tOut, 0.35, 473, 2);

  const hm = await getJson('/api/heatmap/peak-hours?weeks=4&device_id=fasum_hm');
  assert.equal(hm.matrix.length, 7, 'Matriks harus 7 hari');
  assert.equal(hm.matrix[0].length, 24, 'Setiap hari harus 24 jam');
  const dow = (Math.floor((todayStart + 7 * 3600e3) / 86400e3) + 3) % 7;
  assert.equal(hm.matrix[dow][10].count, 1, 'Jam 10:00 harus terhitung');
  assert.equal(hm.matrix[dow][11].count, 1, 'Jam 11:00 harus terhitung (selesai efektif 11:05)');
  assert.equal(hm.matrix[dow][12].count, 0, 'Jam 12:00 harus 0');
  assert.equal(hm.matrix[dow][10].norm, 1, 'Normalisasi puncak harus 1.0');
});

test('Tahap 2 Fitur 4: GET /api/availability menghitung fallback 60m, rata-rata 20 sesi, likely_done (<5W), dan masking UID', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  // Mulai sesi aktif di fasum_uji, lalu kirim 3 pembacaan berkala dengan daya < 5W
  handleEvent({ d: 'fasum_uji', b: 20, s: 1, t: nowSec - 60, te: 0, k: 1, r: 0, u: '05:84:1C:09:A7:E1:00', rl: 1, v: 222, a: 1.2, w: 260, ks: 0.05 });
  handleEvent({ d: 'fasum_uji', b: 20, s: 2, t: nowSec - 6, te: 0, k: 0, r: 0, u: '05:84:1C:09:A7:E1:00', rl: 1, v: 222, a: 0.01, w: 2.1, ks: 0.18 });
  handleEvent({ d: 'fasum_uji', b: 20, s: 3, t: nowSec - 4, te: 0, k: 0, r: 0, u: '05:84:1C:09:A7:E1:00', rl: 1, v: 222, a: 0.01, w: 1.9, ks: 0.18 });
  handleEvent({ d: 'fasum_uji', b: 20, s: 4, t: nowSec - 2, te: 0, k: 0, r: 0, u: '05:84:1C:09:A7:E1:00', rl: 1, v: 222, a: 0.01, w: 1.8, ks: 0.18 });

  const av = await getJson('/api/availability');
  const fUji = av.find(x => x.device_id === 'fasum_uji');
  assert.ok(fUji, 'fasum_uji harus ada di /api/availability');
  assert.equal(fUji.status, 'Terpakai');
  assert.equal(fUji.avg_duration_min, 60, 'Data < 3 sesi valid harus fallback ke 60 menit');
  assert.equal(fUji.likely_done, true, '3 pembacaan < 5W harus menandai likely_done = true');
  assert.ok(fUji.remaining_seconds > 3400 && fUji.remaining_seconds <= 3600);
  assert.ok(fUji.uid.includes('••'), 'UID publik harus disamarkan');
});

test('Tema v2.2: font Node Fasum (JetBrains Mono lokal + fonts-expo.css) tanpa CDN', () => {
  const vendorDir = path.join(__dirname, 'public', 'vendor');
  assert.ok(fs.existsSync(path.join(vendorDir, 'fonts-expo.css')), 'fonts-expo.css harus ada');
  assert.ok(fs.existsSync(path.join(vendorDir, 'jetbrains-mono-regular.woff')), 'JetBrains Mono regular lokal harus ada');
  const css = fs.readFileSync(path.join(vendorDir, 'fonts-expo.css'), 'utf8');
  assert.ok(!/https?:\/\//.test(css), 'fonts-expo.css tidak boleh memuat URL internet');
});

test('Fitur 5: powerTriangle menghitung PF = P/(V*I), Q, sudut, dan menolak beban terlalu kecil', () => {
  const t = powerTriangle(220, 2, 330);              // S = 440 VA -> PF 0.75
  assert.equal(t.s, 440);
  assert.equal(t.pf, 0.75);
  assert.equal(t.pf_src, 'hitung');
  assert.ok(Math.abs(t.q - Math.sqrt(440 ** 2 - 330 ** 2)) < 0.01);
  assert.ok(Math.abs(t.phi - 41.4) < 0.1);
  assert.equal(powerTriangle(222, 0.015, 3.2).pf, null, 'S < 10 VA: PF tidak bermakna');
  assert.equal(powerTriangle(220, 1, 230).pf, 1, 'P > S akibat pembulatan dibatasi PF 1');
  const m = powerTriangle(220, 2, 330, 0.8);         // pf terukur dari master (opsional)
  assert.equal(m.pf, 0.8);
  assert.equal(m.pf_src, 'pzem');
  assert.equal(PF_REF, 0.85);
});

test('Fitur 5: GET /api/power-quality memberi PF tertimbang, deret P vs S, dan proyeksi kWh vs kVAh', async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  // sesi aktif fasum_pf: 4 pembacaan PF 0,75 (220 V, 2 A, 330 W)
  handleEvent({ d: 'fasum_pf', b: 30, s: 1, t: nowSec - 40, te: 0, k: 1, r: 0, u: 'AA:BB:CC:01', rl: 1, v: 220, a: 2, w: 330, ks: 0 });
  for (let k = 0; k < 4; k++) {
    handleEvent({ d: 'fasum_pf', b: 30, s: 2 + k, t: nowSec - 30 + k * 10, te: 0, k: 0, r: 0, u: 'AA:BB:CC:01', rl: 1, v: 220, a: 2, w: 330, ks: 0.01 * (k + 1) });
  }
  assert.equal(last['fasum_pf'].pf, 0.75, 'last[d] menyimpan PF langsung');
  // 1 sesi selesai hari ini agar proyeksi kWh > 0
  const todayStart = wibDayStartMs(Date.now());
  db.prepare('INSERT INTO sessions(uid,device_id,t_in,t_out,kwh,cost,reason) VALUES(?,?,?,?,?,?,?)')
    .run('AA:BB:CC:01', 'fasum_pf', todayStart + 60e3, todayStart + 3600e3, 0.6, 0.6 * 1352, 0);

  const pq = await getJson('/api/power-quality?device_id=fasum_pf&hours=1');
  assert.equal(pq.window.pf_weighted, 0.75, 'PF tertimbang = ΣP·t / ΣS·t');
  assert.equal(pq.window.pct_below_ref, 100, 'seluruh durasi berbeban di bawah 0,85');
  assert.ok(pq.series.length >= 59 && pq.series.length <= 61, 'deret 1 jam per 1 menit');
  assert.ok(pq.series.some(x => x.pf === 0.75));
  const lv = pq.live.find(x => x.device_id === 'fasum_pf');
  assert.equal(lv.pf, 0.75);
  assert.equal(lv.load_pct, 20, '2 A dari relay 10 A = 20%');
  const pj = pq.projection;
  assert.equal(pj.pf_ref_7d, 0.75);
  assert.ok(pj.projected_kwh >= 0.6);
  assert.ok(Math.abs(pj.projected_kvah - pj.projected_kwh / 0.75) < 0.001, 'kVAh = kWh / PF');
  assert.ok(Math.abs(pj.projected_kvarh - Math.sqrt(pj.projected_kvah ** 2 - pj.projected_kwh ** 2)) < 0.001);
  // endpoint lama tetap utuh + bertambah field PF
  const live = await getJson('/api/live/fasum_pf');
  assert.ok(live.length >= 4 && live[live.length - 1].pf === 0.75);
  const ov = await getJson('/api/overview');
  assert.equal(ov.facilities.find(f => f.device_id === 'fasum_pf').pf, 0.75);
});
