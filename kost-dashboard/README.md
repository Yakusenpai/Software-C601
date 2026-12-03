# Pantau Daya Bersama — Dashboard Kost (v2.1)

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
