// =====================================================================
//  config.h - KONFIGURASI (master + node). Isi sekali, salin file SAMA ke
//  folder master/ dan node_fasum/. Hanya FASUM_ID yang beda per node.
// =====================================================================
#pragma once

// ---------------------- WiFi (HANYA dipakai master) ------------------
#define WIFI_SSID      "NamaWiFiKos"
#define WIFI_PASS      "PasswordWiFi"

// ---------------------- Server dashboard (Node.js) -------------------
// IP laptop/PC/VPS yang menjalankan dashboard (cek dengan ipconfig), port 3000.
#define SERVER_URL     "http://192.168.1.50:3000"
#define DEVICE_KEY     "ganti-kunci-rahasia-ini"      // sama dengan DEVICE_KEY di server

// ---------------------------- ESP-NOW --------------------------------
// WAJIB: channel router DIKUNCI ke angka ini (bukan Auto) di pengaturan router.
#define ESPNOW_CHANNEL 6
#define ESPNOW_ENCRYPT 1                              // 1 = terenkripsi (disarankan). 0 hanya untuk uji awal
#define ESPNOW_PMK_STR "PMK-kos-ganti-16"             // TEPAT 16 karakter, ganti
#define ESPNOW_LMK_STR "LMK-kos-ganti-16"             // TEPAT 16 karakter, ganti

// MAC address (cetak dengan mac_finder.ino). Format {0xAA,0xBB,...}
static const uint8_t MASTER_MAC[6] = {0x00, 0x00, 0x00, 0x00, 0x00, 0x00};
#define JML_NODE 4
static const uint8_t NODE_MAC[JML_NODE][6] = {        // indeks 0..3 = fasum1..fasum4
  {0x00, 0x00, 0x00, 0x00, 0x00, 0x01},
  {0x00, 0x00, 0x00, 0x00, 0x00, 0x00},               // semua 0 = belum dipakai
  {0x00, 0x00, 0x00, 0x00, 0x00, 0x00},
  {0x00, 0x00, 0x00, 0x00, 0x00, 0x00},
};

// ------------------- ID fasum (UBAH PER NODE!) -----------------------
// "fasum1" .. "fasum4" (angka terakhir dipakai sebagai nomor node)
#define FASUM_ID       "fasum1"

// ------------------------------ Pin ----------------------------------
// RC522 (VSPI) - node
#define PIN_RC522_SS    5
#define PIN_RC522_RST   22
#define PIN_RC522_SCK   18
#define PIN_RC522_MISO  19
#define PIN_RC522_MOSI  23
// Relay - node (master tidak memakai relay)
#define PIN_RELAY       25
#define RELAY_AKTIF_HIGH true
// PZEM-004T v3 (UART2) - node
#define PIN_PZEM_RX     17
#define PIN_PZEM_TX     16
// microSD (HSPI) - master
#define PIN_SD_CS       27
#define PIN_SD_SCK      14
#define PIN_SD_MISO     26
#define PIN_SD_MOSI     13

// ------------------------ Interval waktu (ms) ------------------------
#define INTERVAL_KIRIM_MS        2000UL     // node: baca PZEM + kirim saat relay ON
#define INTERVAL_HEARTBEAT_MS    10000UL    // node: lapor hidup saat idle
#define INTERVAL_RC522_CEK_MS    1000UL
#define RC522_REINIT_SETELAH_MS  500UL
#define PZEM_TAHAN_MS            1000UL
#define TAP_JEDA_MS              1500UL
#define RETRY_MS                 1500UL     // node: kirim ulang MULAI/SELESAI sampai di-ACK
#define NODE_OFFLINE_MS          25000UL    // master: node dianggap offline
#define CARDS_POLL_MS            60000UL    // master: tarik daftar kartu dari server
#define UPLOAD_BATCH             10         // master: jumlah kejadian per kiriman ke server
#define WIFI_COBA_ULANG_MS       10000UL

// ---------------------- Pengaman sesi (node) -------------------------
#define MAX_WATT        2200.0f             // lewat ini 2x pembacaan berturut -> relay OFF
#define IDLE_WATT       5.0f                // di bawah ini dianggap tidak dipakai
#define IDLE_STOP_MS    (15UL * 60UL * 1000UL)   // tidak dipakai selama ini -> sesi otomatis berakhir
#define MAX_SESI_MS     (6UL * 3600UL * 1000UL)  // batas durasi satu sesi
#define PZEM_GAGAL_MS   15000UL             // PZEM tak terbaca selama ini -> relay OFF
