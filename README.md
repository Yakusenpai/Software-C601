# Pantau Daya Bersama — Dashboard Kost (v2.2)

Dashboard pemantauan daya dan ketersediaan fasilitas umum kost berbasis **Node.js 22+ (`node:sqlite`)**, **Express 4**, dan **ESP32-C3 (ESP-NOW + Gateway microSD)**. Berjalan penuh secara lokal (offline-ready, aset Chart.js 4.4.3 & IBM Plex telah di-vendor di `public/vendor/`).

## Prasyarat
- **Node.js** `>= 22.5.0` (menggunakan modul bawaan `node:sqlite`)

## Instalasi & Menjalankan Server
```bash
npm install
```

Atur variabel lingkungan (PowerShell) sebelum menjalankan di lingkungan produksi/sidang:
```powershell
$env:PORT = "3000"
$env:DEVICE_KEY = "kunci-rahasia-sama-dengan-config-h"
$env:ADMIN_PASSWORD = "password-admin-kuat"
$env:SESSION_SECRET = "rahasia-sesi-acak-panjang"
npm start
```
Buka `http://localhost:3000` di browser.

## Skrip Utilitas & Pengujian
- **Jalankan pengujian otomatis (Tahap 1 & Tahap 2):**
  ```bash
  npm test
  ```
- **Bersihkan sesi uji coba singkat (`< 60` detik) dari `kost.db`:**
  ```bash
  npm run clean-sessions
  ```
- **Isi data simulasi realistis 4 minggu untuk demo sidang:**
  ```bash
  npm run seed-demo
  # Atau tambah sesi aktif + simulasi cucian selesai (<5W):
  node scripts/seed-demo.js --clean --active
  ```
  *(Setiap skrip otomatis mencadangkan database ke `kost.db.bak` sebelum mengubah data.)*

## Baru di v2.2
- **Tema "Node Fasum"** senada dengan web expo interaktif: latar ink gelap, panel kaca, aksen volt cyan + lime, amber untuk biaya, font Space Grotesk + JetBrains Mono. Tema bawaan **Gelap**; tombol tema tetap bisa ke Otomatis / Terang.
- **Tab Kualitas Daya** (`/api/power-quality`):
  - Power factor langsung (gauge cos φ), daya aktif P (W), semu S (VA), reaktif Q (VAR), sudut φ, segitiga daya, beban relay terhadap 10 A.
  - Grafik P vs S + garis PF (1 jam / 6 jam / 24 jam / 7 hari), PF tertimbang energi, PF terendah/tertinggi, % waktu di bawah cos φ 0,85.
  - Proyeksi akhir bulan energi aktif (kWh) vs semu (kVAh) vs reaktif (kVArh), batang harian aktual + proyeksi, dan simulasi target PF (arus, rugi I²R, estimasi kapasitor).
- PF juga tampil di KPI atas (24 jam), kartu Ketersediaan, tabel Daftar Fasilitas, dan catatan grafik daya langsung.

### Cara PF dihitung
Paket node hanya membawa V, A, W (`protocol.h` tidak diubah), jadi server menghitung **PF = P ÷ (V × I)**.
Sampel dengan S < 10 VA atau P < 3 W (relay mati/idle) tidak dihitung karena resolusi arus PZEM membuatnya tidak bermakna.
Bila kelak master menambahkan field opsional `pf` (dari `pzem.pf()`) ke JSON event, nilai terukur itu otomatis dipakai dan disimpan di kolom `readings.pf`
(kolom ditambahkan otomatis; backup `kost.db.bak-pf` dibuat sebelum migrasi). Riwayat PF mengikuti retensi pembacaan, yaitu 7 hari.

### Font tema (sekali saja, butuh internet)
JetBrains Mono 400/700 sudah disertakan. Untuk Space Grotesk jalankan sekali di laptop:
```bash
npm run fetch-fonts
```
Berkas masuk ke `public/vendor/fonts/` dan dashboard tetap berjalan tanpa internet setelahnya. Sebelum dijalankan, antarmuka memakai font cadangan lokal (IBM Plex Sans).

### Data demo
`npm run seed-demo` kini juga mengisi pembacaan V/I/P 7 hari dengan PF realistis per fase cuci (isi air, cuci, buang air, peras).
`npm run unseed-demo` menghapus sesi **dan** pembacaan demo.
