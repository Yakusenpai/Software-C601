# Paket Dashboard Daya Kost - versi ESP-NOW + Gateway

    node (fasum) --ESP-NOW--> master (gateway + SD) --HTTP--> server Node.js --> dashboard web

## 1. Server (laptop/PC)
    cd kost-dashboard
    npm install
    set ADMIN_PASSWORD=passwordmu
    set DEVICE_KEY=ganti-kunci-rahasia-ini     (harus sama dengan config.h)
    set TZ=Asia/Jakarta
    npm start
Catat IP laptop (`ipconfig`), isi ke SERVER_URL di config.h. Izinkan port 3000 di Windows Firewall.
Database baru bernama `kost.db` (data prototipe lama `data.db` tidak dipakai lagi).

## 2. Firmware (Arduino IDE, board package ESP32 versi 2.x maupun 3.x)
1. Upload `firmware/mac_finder` ke tiap ESP32, catat MAC dari Serial Monitor.
2. Edit `firmware/config.h`: WIFI, SERVER_URL, DEVICE_KEY, ESPNOW_CHANNEL, PMK/LMK (16 karakter), MASTER_MAC, NODE_MAC.
3. Salin config.h yang SAMA ke `master/` dan `node_fasum/` (protocol.h juga sudah ada di keduanya, jangan diubah sepihak).
4. Router: KUNCI channel WiFi ke angka ESPNOW_CHANNEL (bukan Auto).
5. Upload `master/master.ino` ke master. Upload `node_fasum/node_fasum.ino` ke tiap node; ubah FASUM_ID (fasum1..fasum4) per node.
6. Library: MFRC522 dan PZEM004Tv30 (node). Master hanya butuh library bawaan.

## 3. Pendaftaran kartu
Tap kartu baru di alat -> ditolak -> login dashboard: muncul "Kartu ditolak terakhir: UID ..." -> klik "Pakai UID ini", isi nama -> Simpan.
Dalam +-1 menit daftar kartu sampai ke node otomatis.

## 4. Uji bertahap
- Master: Serial Monitor harus menampilkan `[SD] OK`, `[WiFi] tersambung`, `[STAT] ... waktu=ok`.
- Node: tap kartu terdaftar -> relay ON, di master muncul `[NODE 1] MULAI`, dashboard menampilkan fasum aktif.
- Matikan router/server, pakai alat, nyalakan lagi -> data harus masuk belakangan (antrean SD).
- Cabut listrik node saat sesi berjalan, nyalakan lagi -> sesi dilaporkan selesai (alasan restart).
