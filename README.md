# Dashboard Daya Kost/Kontrakan

## Jalankan
    npm install
    ADMIN_PASSWORD=passwordkuat SESSION_SECRET=acak123 MQTT_URL=mqtt://localhost:1883 TZ=Asia/Jakarta npm start
Buka http://localhost:3000 (login pemilik: user `admin`).

## Kontrak MQTT (sesuaikan firmware ESP32)
ESP32 -> server:
- `kost/<device_id>/telemetry`  {"v":220.1,"i":0.45,"p":98.2,"kwh":1.234}   (tiap 2-5 detik, kWh = kumulatif PZEM)
- `kost/<device_id>/tap`        {"uid":"A1B2C3D4"}                          (tiap kartu ditap)

Server -> ESP32:
- `kost/<device_id>/relay`  "ON" / "OFF"   (ON saat tap-in valid, OFF saat tap-out atau ditolak)
- `kost/<device_id>/ack`    {"status":"in|out|deny","uid":..,"kwh":..,"cost":..}  (untuk LCD/buzzer)

Fasum baru otomatis terdaftar saat pertama kirim data; ganti namanya lewat dashboard (login, klik nama fasum).
Tap kartu yang sama = tap-out. Kartu lain di fasum yang sedang dipakai = ditolak.

## Node-RED (opsional)
Tidak wajib. Kalau dipakai, cukup teruskan pesan MQTT di atas ke broker yang sama.
